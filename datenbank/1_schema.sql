-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: kanzlei; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA kanzlei;


--
-- Name: abgelegte_nachrichten_sichten(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.abgelegte_nachrichten_sichten() RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE v_zahl integer;
BEGIN
    UPDATE kanzlei.nachricht n
       SET akte_id = v.akte_id, gesichtet_am = now(), gesichtet_von = kanzlei.aktueller_mitarbeiter()
      FROM kanzlei.vorgang v
     WHERE v.id = n.vorgang_id AND v.akte_id IS NOT NULL AND n.richtung = 'eingang' AND n.gesichtet_am IS NULL;
    GET DIAGNOSTICS v_zahl = ROW_COUNT;
    RETURN v_zahl;
END $$;


--
-- Name: ablage_pruefen(uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.ablage_pruefen(p_akte uuid) RETURNS TABLE(befund text, anzahl bigint, betrag numeric, sperrt boolean)
    LANGUAGE sql STABLE
    SET search_path TO 'kanzlei', 'public'
    AS $$
    SELECT 'offene Fristen', count(*), NULL::numeric, true
      FROM kanzlei.frist WHERE akte_id = p_akte AND erledigt_am IS NULL AND geloescht_am IS NULL HAVING count(*) > 0
    UNION ALL
    SELECT 'offene Posten', k.offene_rechnungen::bigint, k.offen, false
      FROM kanzlei.akte_konto k WHERE k.akte_id = p_akte AND k.offen > 0.005
    UNION ALL
    SELECT 'offene Aufgaben', count(*), NULL::numeric, false
      FROM kanzlei.aufgabe WHERE akte_id = p_akte AND erledigt_am IS NULL AND geloescht_am IS NULL HAVING count(*) > 0
    UNION ALL
    SELECT 'ungesichtete Nachrichten', count(*), NULL::numeric, false
      FROM kanzlei.nachricht WHERE akte_id = p_akte AND richtung = 'eingang' AND gesichtet_am IS NULL HAVING count(*) > 0
$$;


--
-- Name: ablagepfad(uuid, uuid, text); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.ablagepfad(p_akte uuid, p_ordner uuid, p_dateiname text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
    SELECT format('akten/%s/%s/%s/%s',
                  a.jahr,
                  lpad(a.nummer::text, 4, '0'),
                  coalesce(kanzlei.pfadtauglich(o.name), 'Dokumente'),
                  coalesce(kanzlei.pfadtauglich(p_dateiname), 'ohne_namen'))
      FROM kanzlei.akte a
      LEFT JOIN kanzlei.aktenordner o ON o.id = p_ordner
     WHERE a.id = p_akte
$$;


--
-- Name: akte_ablegen(uuid, text, text, text, date, date); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_ablegen(p_akte uuid, p_grund text DEFAULT NULL::text, p_archivbox text DEFAULT NULL::text, p_standort text DEFAULT NULL::text, p_aufbewahrung date DEFAULT NULL::date, p_datum date DEFAULT NULL::date) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE
    v_offen  bigint;
    v_status text;
    v_az     text;
    v_nr     integer;
    v_datum  date := coalesce(p_datum, current_date);
BEGIN
    IF NOT kanzlei.ist_mitarbeiter() THEN
        RAISE EXCEPTION 'Kein aktiver Mitarbeiter.';
    END IF;

    SELECT a.status, a.aktenzeichen INTO v_status, v_az
      FROM kanzlei.akte a WHERE a.id = p_akte;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Akte nicht gefunden.';
    END IF;
    IF v_status = 'abgelegt' THEN
        RAISE EXCEPTION 'Akte % ist bereits abgelegt.', v_az;
    END IF;

    SELECT count(*) INTO v_offen FROM kanzlei.frist
     WHERE akte_id = p_akte AND erledigt_am IS NULL AND geloescht_am IS NULL;
    IF v_offen > 0 THEN
        RAISE EXCEPTION 'Akte % hat % offene Frist(en). Eine abgelegte Akte '
                        'mit laufender Frist ist der Anfang eines '
                        'Haftungsfalls - erst erledigen oder streichen.',
                        v_az, v_offen;
    END IF;

    v_nr := kanzlei.naechste_ablagenummer();

    UPDATE kanzlei.akte
       SET status           = 'abgelegt',
           abgelegt_am      = v_datum,
           ablagenummer     = v_nr,
           ablagegrund      = coalesce(nullif(btrim(p_grund), ''), ablagegrund),
           archivbox        = coalesce(nullif(btrim(p_archivbox), ''), archivbox),
           standort         = coalesce(nullif(btrim(p_standort), ''), standort),
           aufbewahrung_bis = coalesce(p_aufbewahrung,
                                       kanzlei.aufbewahrung_bis(v_datum))
     WHERE id = p_akte;

    RETURN v_nr;
END $$;


--
-- Name: akte_abrechnung_pruefen(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_abrechnung_pruefen() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE v_offen numeric;
BEGIN
    IF NEW.status <> 'abzurechnen' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.status = 'abzurechnen' THEN
        RETURN NEW;   -- stand schon so, nicht nachtraeglich bemaengeln
    END IF;

    SELECT sum(s.offen) INTO v_offen
      FROM kanzlei.rechnung_stand s
     WHERE s.akte_id = NEW.id AND s.ist_forderung;

    IF coalesce(v_offen, 0) > 0.005 THEN
        RAISE EXCEPTION
            'Zu dieser Akte ist eine Rechnung ueber % EUR offen. '
            'Dann ist sie nicht abzurechnen, sondern wartet auf Zahlung - '
            'Status "zahlung_offen".', to_char(v_offen, 'FM999G999D00')
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;


--
-- Name: akte_entfernen(uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_entfernen(p_akte uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE
    v_status text;
    v_az     text;
BEGIN
    IF NOT kanzlei.ist_admin() THEN
        RAISE EXCEPTION 'Nur ein Admin darf eine Akte endgueltig loeschen.';
    END IF;

    SELECT a.status, a.aktenzeichen INTO v_status, v_az
      FROM kanzlei.akte a WHERE a.id = p_akte;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Akte nicht gefunden.';
    END IF;
    IF v_status <> 'abgelegt' THEN
        RAISE EXCEPTION 'Akte % ist nicht abgelegt (Stand: %). '
                        'Erst archivieren, dann loeschen.', v_az, v_status;
    END IF;

    PERFORM set_config('kanzlei.akte_entfernen', 'ja', true);

    DELETE FROM kanzlei.termin        WHERE akte_id = p_akte;
    DELETE FROM kanzlei.aufgabe       WHERE akte_id = p_akte;
    DELETE FROM kanzlei.fristprotokoll WHERE frist_id IN (
        SELECT id FROM kanzlei.frist WHERE akte_id = p_akte);
    DELETE FROM kanzlei.frist         WHERE akte_id = p_akte;
    DELETE FROM kanzlei.nachricht     WHERE akte_id = p_akte;
    DELETE FROM kanzlei.vorgang       WHERE akte_id = p_akte;
    DELETE FROM kanzlei.aktenbuchung  WHERE akte_id = p_akte;
    DELETE FROM kanzlei.rechnung      WHERE akte_id = p_akte;
    DELETE FROM kanzlei.aenderungsprotokoll WHERE akte_id = p_akte;
    UPDATE kanzlei.akte_beteiligung SET vertritt_id = NULL WHERE akte_id = p_akte;

    DELETE FROM kanzlei.akte WHERE id = p_akte;

    PERFORM set_config('kanzlei.akte_entfernen', '', true);
END $$;


--
-- Name: akte_faecher_anlegen(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_faecher_anlegen() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
BEGIN
    INSERT INTO kanzlei.aktenordner (akte_id, name, sortierung)
    SELECT NEW.id, f.name, f.sortierung
      FROM (VALUES
         ('Dokumente', 0), ('Mandantschaft', 1), ('Gegner', 2), ('Gericht', 3),
         ('Rechtsschutzversicherung', 4), ('Haftpflichtversicherung', 5),
         ('Versicherungen', 6), ('Rechnungen', 7), ('Notizen', 8),
         ('Muster/Vorlagen', 9)) AS f(name, sortierung);
    RETURN NEW;
END $$;


--
-- Name: akte_nummer_festhalten(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_nummer_festhalten() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.nummer IS DISTINCT FROM OLD.nummer OR NEW.jahr IS DISTINCT FROM OLD.jahr THEN
        RAISE EXCEPTION 'Nummer und Jahrgang einer Akte stehen fest (% / %). '
                        'Die Aufschrift laesst sich im Feld aktenzeichen aendern.',
                        OLD.nummer, OLD.jahr;
    END IF;
    RETURN NEW;
END $$;


--
-- Name: akte_nummer_vergeben(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_nummer_vergeben() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
BEGIN
    IF NEW.jahr IS NULL THEN
        NEW.jahr := extract(year FROM coalesce(NEW.angelegt_am, current_date))::integer;
    END IF;
    IF NEW.nummer IS NULL THEN
        NEW.nummer := kanzlei.naechste_aktennummer(NEW.jahr);
    END IF;
    IF NEW.aktenzeichen IS NULL OR btrim(NEW.aktenzeichen) = '' THEN
        NEW.aktenzeichen := NEW.nummer || '/' || lpad((NEW.jahr % 100)::text, 2, '0');
    END IF;
    RETURN NEW;
END $$;


--
-- Name: akte_stand_nachziehen(uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_stand_nachziehen(p_akte uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE
    v_status text; v_ohne boolean;
    v_offen numeric; v_erstattung numeric; v_rechnungen bigint;
BEGIN
    SELECT a.status, a.ohne_abrechnung INTO v_status, v_ohne
      FROM kanzlei.akte a WHERE a.id = p_akte;

    -- Nur innerhalb der Abrechnungszustaende bewegen. Alles andere ist
    -- eine Einschaetzung des Bearbeiters.
    IF v_status IS NULL OR v_ohne
       OR v_status NOT IN ('abzurechnen', 'zahlung_offen', 'ablagereif') THEN
        RETURN;
    END IF;

    SELECT coalesce(k.offen, 0), coalesce(k.erstattung, 0),
           coalesce(k.rechnungen, 0)
      INTO v_offen, v_erstattung, v_rechnungen
      FROM kanzlei.akte_konto k WHERE k.akte_id = p_akte;

    IF v_offen > 0.005 THEN
        IF v_status <> 'zahlung_offen' THEN
            UPDATE kanzlei.akte SET status = 'zahlung_offen' WHERE id = p_akte;
        END IF;
    ELSIF v_erstattung > 0.005 THEN
        -- Honorar da, Verfahren gegen die Gegenseite laeuft noch: so
        -- lassen, wie es steht. Ablagereif ist die Akte damit nicht.
        RETURN;
    ELSIF v_rechnungen > 0 THEN
        IF v_status <> 'ablagereif' THEN
            UPDATE kanzlei.akte SET status = 'ablagereif' WHERE id = p_akte;
        END IF;
    ELSE
        -- Noch gar nichts berechnet: dann ist abzurechnen richtig.
        IF v_status <> 'abzurechnen' THEN
            UPDATE kanzlei.akte SET status = 'abzurechnen' WHERE id = p_akte;
        END IF;
    END IF;
END $$;


--
-- Name: akte_umfang(uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_umfang(p_akte uuid) RETURNS TABLE(was text, anzahl bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
    SELECT 'Beteiligte', count(*) FROM kanzlei.akte_beteiligung WHERE akte_id = p_akte
    UNION ALL SELECT 'Vorgänge',  count(*) FROM kanzlei.vorgang  WHERE akte_id = p_akte
    UNION ALL SELECT 'Fristen',   count(*) FROM kanzlei.frist    WHERE akte_id = p_akte
    UNION ALL SELECT 'Aufgaben',  count(*) FROM kanzlei.aufgabe  WHERE akte_id = p_akte
    UNION ALL SELECT 'Termine',   count(*) FROM kanzlei.termin   WHERE akte_id = p_akte
    UNION ALL SELECT 'Nachrichten', count(*) FROM kanzlei.nachricht WHERE akte_id = p_akte
    UNION ALL SELECT 'Rechnungen', count(*) FROM kanzlei.rechnung WHERE akte_id = p_akte
    UNION ALL SELECT 'Buchungen', count(*) FROM kanzlei.aktenbuchung WHERE akte_id = p_akte
$$;


--
-- Name: akte_zurueckholen(uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.akte_zurueckholen(p_akte uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
BEGIN
    IF NOT kanzlei.ist_mitarbeiter() THEN
        RAISE EXCEPTION 'Kein aktiver Mitarbeiter.';
    END IF;
    UPDATE kanzlei.akte
       SET status = 'in_bearbeitung', abgelegt_am = NULL
     WHERE id = p_akte AND status = 'abgelegt';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Diese Akte ist nicht abgelegt.';
    END IF;
END $$;


--
-- Name: aktenvorschlag(uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.aktenvorschlag(p_nachricht uuid) RETURNS TABLE(id uuid, aktenzeichen text, rubrum text, status text, grund text)
    LANGUAGE sql STABLE
    SET search_path TO 'kanzlei', 'public'
    AS $$
    WITH n AS MATERIALIZED (
        SELECT n.vorgang_id, lower(coalesce(n.absender, '')) AS absender, x.text,
               regexp_replace(x.text, '\s', '', 'g') AS dicht,
               ' ' || regexp_replace(x.text, '[^[:alnum:]]+', ' ', 'g') || ' ' AS worte
          FROM kanzlei.nachricht n
          LEFT JOIN kanzlei.dokument_text t ON t.dokument_id = n.dokument_id
         CROSS JOIN LATERAL (SELECT lower(concat_ws(' ', n.betreff, n.absender, left(t.text, 3000))) AS text) x
         WHERE n.id = p_nachricht
    ), treffer AS (
        SELECT v.akte_id, 'liegt schon in dieser Akte' AS grund, 100 AS punkte
          FROM n JOIN kanzlei.vorgang v ON v.id = n.vorgang_id
        UNION ALL
        SELECT a.id, 'Aktenzeichen ' || a.altzeichen, 60 FROM n JOIN kanzlei.akte a ON position(lower(a.altzeichen) IN n.text) > 0
        UNION ALL
        SELECT ab.akte_id, 'Zeichen ' || ab.eigenes_az, 50 FROM n JOIN kanzlei.akte_beteiligung ab
            ON length(ab.eigenes_az) >= 5 AND position(regexp_replace(lower(ab.eigenes_az), '\s', '', 'g') IN n.dicht) > 0
        UNION ALL
        SELECT ab.akte_id, 'Absender ' || kanzlei.anzeigename(k), 30 FROM n
          JOIN kanzlei.kontaktweg w ON w.typ = 'email' AND length(w.wert) > 5 AND position(lower(btrim(w.wert)) IN n.absender) > 0
          JOIN kanzlei.kontakt k ON k.id = w.kontakt_id
          JOIN kanzlei.akte_beteiligung ab ON ab.kontakt_id = k.id
        UNION ALL
        SELECT ab.akte_id, 'Name ' || kanzlei.anzeigename(k), 10 FROM n
          JOIN kanzlei.kontakt k ON length(coalesce(k.nachname, k.firmenname)) >= 4
           AND position(' ' || lower(regexp_replace(coalesce(k.nachname, k.firmenname), '[^[:alnum:]]+', ' ', 'g')) || ' ' IN n.worte) > 0
          JOIN kanzlei.akte_beteiligung ab ON ab.kontakt_id = k.id
          JOIN kanzlei.beteiligungsrolle r ON r.id = ab.rolle_id AND r.bezeichnung IN ('Mandant', 'Gegner')
    )
    SELECT a.id, a.aktenzeichen, a.rubrum, a.status, string_agg(DISTINCT t.grund, ', ')
      FROM treffer t JOIN kanzlei.akte a ON a.id = t.akte_id AND a.geloescht_am IS NULL
     GROUP BY a.id
     ORDER BY sum(t.punkte) DESC, a.status = 'abgelegt', a.angelegt_am DESC
     LIMIT 5
$$;


--
-- Name: aktueller_mitarbeiter(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.aktueller_mitarbeiter() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
    SELECT m.id
      FROM kanzlei.mitarbeiter m
     WHERE m.auth_user_id = auth.uid()
       AND m.aktiv
       AND m.geloescht_am IS NULL
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: kontakt; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.kontakt (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legacy_betnr integer,
    typ text NOT NULL,
    anrede text,
    titel text,
    vorname text,
    nachname text,
    geburtsname text,
    geburtsdatum date,
    geburtsort text,
    todesdatum date,
    staatsangehoerigkeit text,
    beruf text,
    familienstand text,
    firmenname text,
    rechtsform text,
    registergericht text,
    registernummer text,
    ust_id text,
    suchname text,
    briefanrede text,
    notizen text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    erstellt_von uuid,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    geloescht_am timestamp with time zone,
    CONSTRAINT kontakt_felder_passend CHECK (((typ = 'organisation'::text) OR ((firmenname IS NULL) AND (rechtsform IS NULL)))),
    CONSTRAINT kontakt_name_vorhanden CHECK ((((typ = 'natuerliche_person'::text) AND (nachname IS NOT NULL)) OR ((typ = 'organisation'::text) AND (firmenname IS NOT NULL)))),
    CONSTRAINT kontakt_typ_check CHECK ((typ = ANY (ARRAY['natuerliche_person'::text, 'organisation'::text])))
);


--
-- Name: anzeigename(kanzlei.kontakt); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.anzeigename(k kanzlei.kontakt) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
    SELECT CASE WHEN k.firmenname IS NOT NULL
                THEN concat_ws(' ', k.firmenname, k.rechtsform)
                ELSE coalesce(nullif(concat_ws(' ', k.titel, k.vorname, k.nachname), ''), k.suchname) END
$$;


--
-- Name: aufbewahrung_bis(date); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.aufbewahrung_bis(p_ende date DEFAULT CURRENT_DATE) RETURNS date
    LANGUAGE sql IMMUTABLE
    AS $$
    SELECT make_date(extract(year FROM p_ende)::integer + 6, 12, 31)
$$;


--
-- Name: dateityp(text); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.dateityp(p_name text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'kanzlei', 'public'
    AS $_$
    SELECT coalesce(
        (SELECT t.typ FROM (VALUES
            ('pdf',  'application/pdf'),
            ('png',  'image/png'),
            ('jpg',  'image/jpeg'),
            ('jpeg', 'image/jpeg'),
            ('gif',  'image/gif'),
            ('bmp',  'image/bmp'),
            ('webp', 'image/webp'),
            ('tif',  'image/tiff'),
            ('tiff', 'image/tiff'),
            ('svg',  'image/svg+xml'),
            ('txt',  'text/plain; charset=utf-8'),
            ('csv',  'text/csv; charset=utf-8'),
            ('xml',  'text/xml; charset=utf-8'),
            ('html', 'text/html; charset=utf-8'),
            ('htm',  'text/html; charset=utf-8'),
            ('eml',  'message/rfc822'),
            ('msg',  'application/vnd.ms-outlook'),
            ('rtf',  'application/rtf'),
            ('doc',  'application/msword'),
            ('dot',  'application/msword'),
            ('docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
            ('dotx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.template'),
            ('xls',  'application/vnd.ms-excel'),
            ('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
            ('ppt',  'application/vnd.ms-powerpoint'),
            ('pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'),
            ('odt',  'application/vnd.oasis.opendocument.text'),
            ('ods',  'application/vnd.oasis.opendocument.spreadsheet'),
            ('zip',  'application/zip'),
            ('json', 'application/json'),
            ('p7s',  'application/pkcs7-signature'),
            ('pkcs7','application/pkcs7-mime')
         ) AS t(endung, typ)
          WHERE t.endung = lower(substring(p_name from '\.([A-Za-z0-9]+)$'))),
        'application/octet-stream');
$_$;


--
-- Name: dokument_nur_aus_papierkorb(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.dokument_nur_aus_papierkorb() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.geloescht_am IS NULL THEN
        RAISE EXCEPTION 'Diese Datei liegt nicht im Papierkorb. Erst dorthin '
                        'verschieben, dann endgueltig loeschen.';
    END IF;
    RETURN OLD;
END $$;


--
-- Name: frist_nicht_loeschen(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.frist_nicht_loeschen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF coalesce(current_setting('kanzlei.akte_entfernen', true), '') = 'ja' THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION
        'Eine Frist wird nicht geloescht, sondern gestrichen - sie muss im '
        'Fristenkalender erkennbar bleiben (BGH XII ZB 338/24). Dafuer '
        'geloescht_am setzen.';
END $$;


--
-- Name: frist_protokollieren(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.frist_protokollieren() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $_$
DECLARE
    v_wer uuid := kanzlei.aktueller_mitarbeiter();
    v_felder text[] := ARRAY['typ', 'bezeichnung', 'beschreibung', 'faellig_am',
                             'beginnt_am', 'sachbearbeiter_id', 'erledigt_am',
                             'erledigungsvermerk', 'hauptfrist_id'];
    f text;
    v_alt text;
    v_neu text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO kanzlei.fristprotokoll
            (frist_id, mitarbeiter_id, aktion, feld, nachher)
        VALUES (NEW.id, v_wer, 'angelegt', 'faellig_am', NEW.faellig_am::text);
        RETURN NEW;
    END IF;

    -- Streichen und Zurueckholen sind eigene Vorgaenge, keine Aenderung.
    IF OLD.geloescht_am IS NULL AND NEW.geloescht_am IS NOT NULL THEN
        INSERT INTO kanzlei.fristprotokoll
            (frist_id, mitarbeiter_id, aktion, feld, vorher, nachher)
        VALUES (NEW.id, v_wer, 'gestrichen', 'faellig_am',
                OLD.faellig_am::text, NULL);
        RETURN NEW;
    END IF;
    IF OLD.geloescht_am IS NOT NULL AND NEW.geloescht_am IS NULL THEN
        INSERT INTO kanzlei.fristprotokoll
            (frist_id, mitarbeiter_id, aktion, feld, nachher)
        VALUES (NEW.id, v_wer, 'wiederhergestellt', 'faellig_am',
                NEW.faellig_am::text);
        RETURN NEW;
    END IF;

    FOREACH f IN ARRAY v_felder LOOP
        EXECUTE format('SELECT ($1).%I::text, ($2).%I::text', f, f)
           INTO v_alt, v_neu USING OLD, NEW;
        IF v_alt IS DISTINCT FROM v_neu THEN
            INSERT INTO kanzlei.fristprotokoll
                (frist_id, mitarbeiter_id, aktion, feld, vorher, nachher)
            VALUES (NEW.id, v_wer, 'geaendert', f, v_alt, v_neu);
        END IF;
    END LOOP;

    RETURN NEW;
END $_$;


--
-- Name: fristen_anlegen(uuid, jsonb); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.fristen_anlegen(p_akte uuid, p_fristen jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE f jsonb; v_id uuid; v_ich uuid := kanzlei.aktueller_mitarbeiter();
BEGIN
    FOR f IN SELECT * FROM jsonb_array_elements(coalesce(p_fristen, '[]')) LOOP
        INSERT INTO kanzlei.frist (akte_id, typ, bezeichnung, faellig_am, sachbearbeiter_id)
        VALUES (p_akte, f->>'typ', f->>'bezeichnung', (f->>'faellig_am')::date, v_ich) RETURNING id INTO v_id;
        IF f->>'vorfrist_am' IS NOT NULL THEN
            INSERT INTO kanzlei.frist (akte_id, typ, bezeichnung, faellig_am, sachbearbeiter_id, hauptfrist_id)
            VALUES (p_akte, 'vorfrist', 'Vorfrist: ' || (f->>'bezeichnung'), (f->>'vorfrist_am')::date, v_ich, v_id);
        END IF;
    END LOOP;
END $$;


--
-- Name: ist_admin(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.ist_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
    SELECT EXISTS (
        SELECT 1 FROM kanzlei.mitarbeiter m
         WHERE m.auth_user_id = auth.uid()
           AND m.aktiv AND m.geloescht_am IS NULL
           AND m.rolle = 'admin')
$$;


--
-- Name: ist_mitarbeiter(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.ist_mitarbeiter() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
    SELECT kanzlei.aktueller_mitarbeiter() IS NOT NULL
$$;


--
-- Name: kollision(uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.kollision(p_kontakt uuid) RETURNS TABLE(name text, rolle text, gegenseite boolean, akte_id uuid, aktenzeichen text, rubrum text, gleich boolean)
    LANGUAGE sql STABLE
    SET search_path TO 'kanzlei', 'public'
    AS $$
    WITH ich AS MATERIALIZED (
        SELECT k.id, lower(kanzlei.anzeigename(k)) AS name, lower(k.nachname) AS nachname,
               ARRAY(SELECT w FROM regexp_split_to_table(lower(k.firmenname), '[^[:alnum:]]+') w
                      WHERE length(w) > 3 AND w <> ALL (ARRAY['gmbh', 'mbh', 'gesellschaft', 'verein', 'partg', 'stadt', 'kanzlei',
                            'rechtsanwalt', 'rechtsanwälte', 'versicherung', 'versicherungs', 'deutsche', 'deutschland', 'gericht', 'amtsgericht', 'landgericht'])) AS worte
          FROM kanzlei.kontakt k WHERE k.id = p_kontakt
    )
    SELECT kanzlei.anzeigename(k), r.bezeichnung, r.gegenseite, a.id, a.aktenzeichen, a.rubrum,
           k.id = ich.id OR lower(kanzlei.anzeigename(k)) = ich.name
      FROM ich
      JOIN kanzlei.kontakt k ON k.id = ich.id
        OR lower(k.nachname) = ich.nachname OR lower(k.nachname) = ANY (ich.worte)
        OR regexp_split_to_array(lower(k.firmenname), '[^[:alnum:]]+') && (ich.worte || ich.nachname)
      JOIN kanzlei.akte_beteiligung ab ON ab.kontakt_id = k.id
      JOIN kanzlei.beteiligungsrolle r ON r.id = ab.rolle_id
      JOIN kanzlei.akte a ON a.id = ab.akte_id AND a.geloescht_am IS NULL
     ORDER BY 7 DESC, r.gegenseite DESC, a.angelegt_am DESC
     LIMIT 25
$$;


--
-- Name: kontakt_akten(uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.kontakt_akten(p_kontakt uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
    SELECT count(DISTINCT akte_id) FROM kanzlei.akte_beteiligung
     WHERE kontakt_id = p_kontakt
$$;


--
-- Name: konto_verbinden(text, text); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.konto_verbinden(p_email text, p_kuerzel text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE
    v_user uuid;
    v_mitarbeiter uuid;
BEGIN
    SELECT id INTO v_user FROM auth.users WHERE lower(email) = lower(p_email);
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Kein Anmeldekonto mit der E-Mail-Adresse %', p_email;
    END IF;

    UPDATE kanzlei.mitarbeiter
       SET auth_user_id = v_user
     WHERE kuerzel = p_kuerzel
    RETURNING id INTO v_mitarbeiter;

    IF v_mitarbeiter IS NULL THEN
        RAISE EXCEPTION 'Kein Mitarbeiter mit dem Kuerzel %', p_kuerzel;
    END IF;

    RETURN v_mitarbeiter;
END $$;


--
-- Name: mandat_anlegen(jsonb); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.mandat_anlegen(p jsonb) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE v_id uuid;
BEGIN
    IF nullif(btrim(p->>'rubrum'), '') IS NULL THEN RAISE EXCEPTION 'Das Rubrum fehlt.'; END IF;
    INSERT INTO kanzlei.akte (rubrum, gegenstand, art, status, angelegt_am, referat_id, sachbearbeiter_id, streitwert, notizen)
    VALUES (btrim(p->>'rubrum'), nullif(btrim(p->>'gegenstand'), ''), 'mandat', 'neu', coalesce((p->>'angelegt_am')::date, current_date),
            nullif(p->>'referat_id', '')::uuid, kanzlei.aktueller_mitarbeiter(), (p->>'streitwert')::numeric, nullif(btrim(p->>'notizen'), ''))
    RETURNING id INTO v_id;

    INSERT INTO kanzlei.akte_beteiligung (akte_id, kontakt_id, rolle_id, rang)
    SELECT v_id, (b.wert->>'kontakt_id')::uuid, r.id, b.nr
      FROM jsonb_array_elements(coalesce(p->'beteiligte', '[]')) WITH ORDINALITY AS b(wert, nr)
      JOIN kanzlei.beteiligungsrolle r ON r.bezeichnung = b.wert->>'rolle';

    PERFORM kanzlei.fristen_anlegen(v_id, p->'fristen');
    RETURN v_id;
END $$;


--
-- Name: nachricht_zuordnen(uuid, uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.nachricht_zuordnen(p_nachricht uuid, p_akte uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE
    n kanzlei.nachricht;
    v_fach uuid;
BEGIN
    SELECT * INTO n FROM kanzlei.nachricht WHERE id = p_nachricht FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Nachricht nicht gefunden.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM kanzlei.akte WHERE id = p_akte AND geloescht_am IS NULL) THEN
        RAISE EXCEPTION 'Akte nicht gefunden.';
    END IF;
    SELECT id INTO v_fach FROM kanzlei.aktenordner WHERE akte_id = p_akte AND name = 'Dokumente' AND geloescht_am IS NULL LIMIT 1;

    IF n.vorgang_id IS NULL THEN
        INSERT INTO kanzlei.vorgang (akte_id, ordner_id, art, betreff, zeitpunkt, bearbeiter_id, richtung)
        VALUES (p_akte, v_fach, CASE n.kanal WHEN 'bea' THEN 'beA-Nachricht' WHEN 'email' THEN 'E-Mail' ELSE 'Eingangspost' END,
                n.betreff, coalesce(n.empfangen_am, n.gesendet_am, now()), kanzlei.aktueller_mitarbeiter(), n.richtung)
        RETURNING id INTO n.vorgang_id;
        IF n.dokument_id IS NOT NULL THEN
            INSERT INTO kanzlei.vorgang_dokument (vorgang_id, dokument_id, rolle, storage_schluessel)
            SELECT n.vorgang_id, d.id, 'dokument', d.storage_schluessel FROM kanzlei.dokument d WHERE d.id = n.dokument_id;
        END IF;
    ELSE
        UPDATE kanzlei.vorgang SET akte_id = p_akte, ordner_id = v_fach
         WHERE id = n.vorgang_id AND akte_id IS DISTINCT FROM p_akte;
    END IF;

    UPDATE kanzlei.nachricht
       SET akte_id = p_akte, vorgang_id = n.vorgang_id, gesichtet_am = now(), gesichtet_von = kanzlei.aktueller_mitarbeiter()
     WHERE id = p_nachricht;
END $$;


--
-- Name: nachricht_zurueck(uuid, uuid); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.nachricht_zurueck(p_nachricht uuid, p_akte_vorher uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE v_vorgang uuid;
BEGIN
    UPDATE kanzlei.nachricht SET akte_id = NULL, gesichtet_am = NULL, gesichtet_von = NULL
     WHERE id = p_nachricht RETURNING vorgang_id INTO v_vorgang;
    UPDATE kanzlei.vorgang
       SET akte_id = p_akte_vorher,
           ordner_id = (SELECT id FROM kanzlei.aktenordner WHERE akte_id = p_akte_vorher AND name = 'Dokumente' AND geloescht_am IS NULL LIMIT 1)
     WHERE id = v_vorgang AND akte_id IS DISTINCT FROM p_akte_vorher;
END $$;


--
-- Name: naechste_ablagenummer(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.naechste_ablagenummer() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE v_nr integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('ablagenummer'));
    SELECT coalesce(max(ablagenummer), 0) + 1 INTO v_nr FROM kanzlei.akte;
    RETURN v_nr;
END $$;


--
-- Name: naechste_aktennummer(integer); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.naechste_aktennummer(p_jahr integer DEFAULT NULL::integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE
    v_jahr integer := coalesce(p_jahr, extract(year FROM current_date)::integer);
    v_nr   integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('aktennummer:' || v_jahr));
    SELECT coalesce(max(a.nummer), 0) + 1 INTO v_nr
      FROM kanzlei.akte a WHERE a.jahr = v_jahr;
    RETURN v_nr;
END $$;


--
-- Name: naechstes_aktenzeichen(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.naechstes_aktenzeichen() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
    SELECT (coalesce(max(a.nummer), 0) + 1) || '/'
           || lpad((extract(year FROM current_date)::integer % 100)::text, 2, '0')
      FROM kanzlei.akte a
     WHERE a.jahr = extract(year FROM current_date)::integer
$$;


--
-- Name: papierkorbpfad(text, uuid, text); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.papierkorbpfad(p_art text, p_id uuid, p_dateiname text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
    SELECT format('papierkorb/%s/%s/%s',
                  CASE WHEN p_art = 'dokument' THEN 'd' ELSE 'z' END,
                  p_id,
                  coalesce(kanzlei.pfadtauglich(p_dateiname), 'ohne_namen'))
$$;


--
-- Name: pfadtauglich(text); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.pfadtauglich(p_text text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
    SELECT nullif(btrim(
        regexp_replace(
            -- Erst die deutschen Sonderzeichen sinnvoll ersetzen, damit aus
            -- "Prüfung" nicht "Pr_fung" wird.
            translate(
                replace(replace(replace(
                replace(replace(replace(
                replace(coalesce(p_text, ''),
                    'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue'),
                    'Ä', 'Ae'), 'Ö', 'Oe'), 'Ü', 'Ue'),
                    'ß', 'ss'),
                -- haeufige weitere Akzente auf ihren Grundbuchstaben
                'àáâãåèéêëìíîïñòóôõùúûýÀÁÂÃÅÈÉÊËÌÍÎÏÑÒÓÔÕÙÚÛÝ',
                'aaaaaeeeeiiiinooooouuuyAAAAAEEEEIIIINOOOOOUUUY'),
            -- alles Uebrige, was im Schluessel nichts zu suchen hat
            '[^A-Za-z0-9._ ()\-]', '_', 'g'),
        ' '), '')
$$;


--
-- Name: setze_geaendert_am(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.setze_geaendert_am() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.geaendert_am := now();
    RETURN NEW;
END;
$$;


--
-- Name: volltextsuche(text, uuid, integer); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.volltextsuche(p_frage text, p_akte uuid DEFAULT NULL::uuid, p_grenze integer DEFAULT 30) RETURNS TABLE(dokument_id uuid, zuordnung_id uuid, akte_id uuid, aktenzeichen text, rubrum text, dateiname text, mime_typ text, groesse_bytes bigint, storage_schluessel text, zeitpunkt timestamp with time zone, von text, auszug text)
    LANGUAGE sql STABLE
    SET search_path TO 'kanzlei', 'public'
    AS $$
    WITH frage AS MATERIALIZED (
        SELECT regexp_replace(websearch_to_tsquery('german', p_frage)::text, '(''[^'']+'')', '\1:*', 'g')::tsquery AS q
    ), kandidat AS MATERIALIZED (
        -- shortcut: gewichtet werden höchstens 500 Treffer, weil das Gewichten teuer ist. Bei Allerweltswörtern
        -- kann ein besserer Treffer fehlen; dann hilft ein zweites Wort.
        SELECT d.id, d.dateiname ILIKE '%' || btrim(p_frage) || '%' AS im_namen
          FROM frage f
          JOIN kanzlei.dokument d ON d.geloescht_am IS NULL
         WHERE (d.id IN (SELECT x.dokument_id FROM kanzlei.dokument_text x, frage y WHERE x.suche @@ y.q)
                OR (btrim(p_frage) <> '' AND d.dateiname ILIKE '%' || btrim(p_frage) || '%'))
           AND (p_akte IS NULL OR EXISTS (SELECT 1 FROM kanzlei.vorgang_dokument vd JOIN kanzlei.vorgang v ON v.id = vd.vorgang_id
                                           WHERE vd.dokument_id = d.id AND v.akte_id = p_akte
                                             AND vd.geloescht_am IS NULL AND v.geloescht_am IS NULL))
         ORDER BY im_namen DESC
         LIMIT 500
    ), gefunden AS MATERIALIZED (
        SELECT k.id, coalesce(ts_rank(t.suche, f.q), 0) + k.im_namen::int AS rang
          FROM kandidat k CROSS JOIN frage f
          LEFT JOIN kanzlei.dokument_text t ON t.dokument_id = k.id
         ORDER BY rang DESC, k.id
         LIMIT least(p_grenze, 100)
    )
    SELECT d.id, ad.zuordnung_id, ad.akte_id, a.aktenzeichen, a.rubrum, d.dateiname, d.mime_typ, d.groesse_bytes,
           coalesce(ad.storage_schluessel, d.storage_schluessel), ad.zeitpunkt, ad.von,
           CASE WHEN t.suche @@ f.q THEN
               ts_headline('german', left(t.text, 400000), f.q,
                   'StartSel=' || chr(57344) || ', StopSel=' || chr(57345) || ', MaxFragments=2, MinWords=12, MaxWords=32, FragmentDelimiter=" … "') END
      FROM gefunden g
      CROSS JOIN frage f
      JOIN kanzlei.dokument d ON d.id = g.id
      LEFT JOIN kanzlei.dokument_text t ON t.dokument_id = d.id
      LEFT JOIN LATERAL (SELECT * FROM kanzlei.akte_dokument x
                          WHERE x.dokument_id = d.id AND (p_akte IS NULL OR x.akte_id = p_akte)
                          ORDER BY x.zeitpunkt DESC LIMIT 1) ad ON true
      LEFT JOIN kanzlei.akte a ON a.id = ad.akte_id
     ORDER BY g.rang DESC, ad.zeitpunkt DESC NULLS LAST
$$;


--
-- Name: zahlung_stand_nachziehen(); Type: FUNCTION; Schema: kanzlei; Owner: -
--

CREATE FUNCTION kanzlei.zahlung_stand_nachziehen() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'kanzlei', 'public'
    AS $$
DECLARE v_akte uuid;
BEGIN
    IF TG_TABLE_NAME = 'rechnung' THEN
        v_akte := coalesce(NEW.akte_id, OLD.akte_id);
    ELSE
        SELECT akte_id INTO v_akte FROM kanzlei.rechnung
         WHERE id = coalesce(NEW.rechnung_id, OLD.rechnung_id);
    END IF;

    IF v_akte IS NOT NULL THEN
        PERFORM kanzlei.akte_stand_nachziehen(v_akte);
    END IF;
    RETURN NULL;
END $$;


--
-- Name: dokument; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.dokument (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sha256 character(64),
    vorhanden boolean DEFAULT true NOT NULL,
    dateiname text NOT NULL,
    endung text,
    groesse_bytes bigint,
    mime_typ text,
    pfad_original text,
    pfad_archiv text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    storage_schluessel text,
    ist_platzhalter boolean DEFAULT false NOT NULL,
    geloescht_am timestamp with time zone,
    geloescht_von uuid,
    CONSTRAINT dokument_pruefsumme_wenn_vorhanden CHECK (((NOT vorhanden) OR (sha256 IS NOT NULL)))
);


--
-- Name: vorgang; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.vorgang (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legacy_hnr bigint,
    akte_id uuid,
    ordner_id uuid,
    kontakt_id uuid,
    art text NOT NULL,
    betreff text,
    zeitpunkt timestamp with time zone NOT NULL,
    bearbeiter_id uuid,
    richtung text,
    wichtig boolean DEFAULT false NOT NULL,
    notiz_rtf text,
    notiz_text text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    geloescht_am timestamp with time zone,
    CONSTRAINT vorgang_richtung_check CHECK ((richtung = ANY (ARRAY['eingang'::text, 'ausgang'::text, 'intern'::text])))
);


--
-- Name: vorgang_dokument; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.vorgang_dokument (
    vorgang_id uuid NOT NULL,
    dokument_id uuid NOT NULL,
    rolle text DEFAULT 'dokument'::text NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    storage_schluessel text,
    geloescht_am timestamp with time zone,
    geloescht_von uuid,
    CONSTRAINT vorgang_dokument_rolle_check CHECK ((rolle = ANY (ARRAY['dokument'::text, 'anlage'::text])))
);


--
-- Name: ablageplan; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.ablageplan WITH (security_invoker='true') AS
 WITH roh AS (
         SELECT vd.id AS zuordnung_id,
            vd.dokument_id,
            vd.rolle,
            vd.storage_schluessel AS liegt_bei,
            vd.geloescht_am,
            v.akte_id,
            v.ordner_id,
            d.dateiname,
            d.sha256,
            d.groesse_bytes,
            d.pfad_original,
            d.vorhanden,
            row_number() OVER (PARTITION BY v.akte_id, v.ordner_id, (lower(d.dateiname)) ORDER BY d.id) AS lauf
           FROM ((kanzlei.vorgang_dokument vd
             JOIN kanzlei.vorgang v ON ((v.id = vd.vorgang_id)))
             JOIN kanzlei.dokument d ON ((d.id = vd.dokument_id)))
          WHERE (v.akte_id IS NOT NULL)
        )
 SELECT zuordnung_id,
    dokument_id,
    rolle,
    liegt_bei,
    geloescht_am,
    akte_id,
    ordner_id,
    dateiname,
    sha256,
    groesse_bytes,
    pfad_original,
    vorhanden,
    lauf,
        CASE
            WHEN (lauf = 1) THEN kanzlei.ablagepfad(akte_id, ordner_id, dateiname)
            ELSE kanzlei.ablagepfad(akte_id, ordner_id, regexp_replace(dateiname, '(\.[^.]+)?$'::text, ((' ('::text || lauf) || ')\1'::text)))
        END AS soll_pfad
   FROM roh;


--
-- Name: aenderungsprotokoll; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.aenderungsprotokoll (
    id bigint NOT NULL,
    zeitpunkt timestamp with time zone DEFAULT now() NOT NULL,
    mitarbeiter_id uuid,
    akte_id uuid,
    kontakt_id uuid,
    aktion text NOT NULL,
    tabelle text,
    datensatz_id uuid,
    details jsonb
);


--
-- Name: aenderungsprotokoll_id_seq; Type: SEQUENCE; Schema: kanzlei; Owner: -
--

CREATE SEQUENCE kanzlei.aenderungsprotokoll_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: aenderungsprotokoll_id_seq; Type: SEQUENCE OWNED BY; Schema: kanzlei; Owner: -
--

ALTER SEQUENCE kanzlei.aenderungsprotokoll_id_seq OWNED BY kanzlei.aenderungsprotokoll.id;


--
-- Name: akte; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.akte (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legacy_nr bigint,
    aktenzeichen text NOT NULL,
    rubrum text,
    art text DEFAULT 'mandat'::text NOT NULL,
    referat_id uuid,
    sachbearbeiter_id uuid,
    angelegt_am date NOT NULL,
    gegenstand text,
    streitwert numeric(12,2),
    stundensatz numeric(8,2),
    abgelegt_am date,
    ablagenummer integer,
    ablagegrund text,
    aufbewahrung_bis date,
    bezeichnung_mandant text,
    bezeichnung_gegner text,
    notizen text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    geloescht_am timestamp with time zone,
    status text DEFAULT 'neu'::text NOT NULL,
    nummer integer NOT NULL,
    jahr integer NOT NULL,
    altzeichen text,
    ohne_abrechnung boolean DEFAULT false NOT NULL,
    abrechnung_hinweis text,
    archivbox text,
    standort text,
    CONSTRAINT akte_ablage_plausibel CHECK (((abgelegt_am IS NULL) OR (abgelegt_am >= angelegt_am))),
    CONSTRAINT akte_abrechnung_widerspruchsfrei CHECK ((NOT (ohne_abrechnung AND (status = 'abzurechnen'::text)))),
    CONSTRAINT akte_art_check CHECK ((art = ANY (ARRAY['mandat'::text, 'generalakte'::text, 'intern'::text]))),
    CONSTRAINT akte_jahr_plausibel CHECK (((jahr >= 1950) AND (jahr <= 2200) AND (nummer > 0))),
    CONSTRAINT akte_status_bekannt CHECK ((status = ANY (ARRAY['neu'::text, 'in_bearbeitung'::text, 'wartet'::text, 'entscheidungsreif'::text, 'abzurechnen'::text, 'zahlung_offen'::text, 'ablagereif'::text, 'abgelegt'::text]))),
    CONSTRAINT akte_status_passt_zur_ablage CHECK (((status = 'abgelegt'::text) = (abgelegt_am IS NOT NULL)))
);


--
-- Name: aufgabe; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.aufgabe (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legacy_frnr bigint,
    akte_id uuid,
    typ text NOT NULL,
    betreff text,
    beschreibung text,
    faellig_am date,
    prioritaet text,
    zustaendig_id uuid,
    erledigt_am date,
    erledigt_von uuid,
    frist_id uuid,
    vorgang_id uuid,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    geloescht_am timestamp with time zone,
    CONSTRAINT aufgabe_prioritaet_check CHECK ((prioritaet = ANY (ARRAY['niedrig'::text, 'normal'::text, 'hoch'::text]))),
    CONSTRAINT aufgabe_typ_check CHECK ((typ = ANY (ARRAY['aufgabe'::text, 'wiedervorlage'::text, 'ablagepruefung'::text])))
);


--
-- Name: frist; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.frist (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legacy_frnr bigint,
    akte_id uuid NOT NULL,
    typ text NOT NULL,
    bezeichnung text NOT NULL,
    beschreibung text,
    faellig_am date NOT NULL,
    beginnt_am date,
    sachbearbeiter_id uuid,
    erledigt_am date,
    erledigt_von uuid,
    erledigungsvermerk text,
    erledigung_vorgang_id uuid,
    hauptfrist_id uuid,
    vorgang_id uuid,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    geloescht_am timestamp with time zone,
    CONSTRAINT frist_erledigung_vollstaendig CHECK (((erledigt_am IS NULL) = (erledigt_von IS NULL))),
    CONSTRAINT frist_typ_check CHECK ((typ = ANY (ARRAY['notfrist'::text, 'frist'::text, 'vorfrist'::text]))),
    CONSTRAINT frist_vorfrist_hat_hauptfrist CHECK (((typ <> 'vorfrist'::text) OR (hauptfrist_id IS NOT NULL))),
    CONSTRAINT frist_vorfrist_vor_hauptfrist CHECK (((typ <> 'vorfrist'::text) OR (beginnt_am IS NULL) OR (beginnt_am <= faellig_am)))
);


--
-- Name: mitarbeiter; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.mitarbeiter (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kuerzel text NOT NULL,
    name text NOT NULL,
    rolle text DEFAULT 'mitarbeiter'::text NOT NULL,
    email text,
    aktiv boolean DEFAULT true NOT NULL,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    geloescht_am timestamp with time zone,
    auth_user_id uuid,
    CONSTRAINT mitarbeiter_rolle_check CHECK ((rolle = ANY (ARRAY['anwalt'::text, 'mitarbeiter'::text, 'admin'::text])))
);


--
-- Name: rechnung; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.rechnung (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legacy_knr bigint,
    rechnungsnummer text NOT NULL,
    akte_id uuid,
    empfaenger_id uuid,
    empfaenger_text text,
    art text DEFAULT 'rechnung'::text NOT NULL,
    datum date NOT NULL,
    gegenstandswert numeric(12,2),
    nettobetrag numeric(12,2),
    ust_satz numeric(5,2),
    ust_betrag numeric(12,2),
    bruttobetrag numeric(12,2) NOT NULL,
    bezahlt_am date,
    bezahlt_betrag numeric(12,2),
    nach_rvg boolean DEFAULT true NOT NULL,
    ersteller_id uuid,
    dokument_id uuid,
    storniert_am date,
    stornogrund text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    bezeichnung text,
    zahlungsstand text DEFAULT 'offen'::text NOT NULL,
    zahlungsstand_am date,
    faellig_am date,
    gedruckt_am date,
    mahnstufe smallint DEFAULT 0 NOT NULL,
    kein_honorar boolean DEFAULT false NOT NULL,
    CONSTRAINT rechnung_art_chk CHECK ((art = ANY (ARRAY['rechnung'::text, 'vorschuss'::text, 'gutschrift'::text, 'berichtigung'::text, 'beratungshilfe'::text, 'pkh'::text, 'kostenfestsetzung'::text]))),
    CONSTRAINT rechnung_zahlungsstand_chk CHECK ((zahlungsstand = ANY (ARRAY['offen'::text, 'teilzahlung'::text, 'gemahnt'::text, 'bezahlt'::text, 'ueberzahlt'::text, 'ausgebucht'::text, 'gutgeschrieben'::text, 'storniert'::text, 'zurueckgestellt'::text, 'geloescht'::text])))
);


--
-- Name: rechnungszahlung; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.rechnungszahlung (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rechnung_id uuid NOT NULL,
    buchung_id uuid,
    betrag numeric(12,2) NOT NULL,
    bemerkung text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: zahlungsnachweis; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.zahlungsnachweis (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rechnung_id uuid NOT NULL,
    quelle text NOT NULL,
    fremd_id text NOT NULL,
    datum date NOT NULL,
    betrag numeric(12,2) NOT NULL,
    verwendungszweck text,
    stufe text NOT NULL,
    bemerkung text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT zahlungsnachweis_stufe_chk CHECK ((stufe = ANY (ARRAY['sicher'::text, 'wahrscheinlich'::text, 'unklar'::text])))
);


--
-- Name: rechnung_stand; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.rechnung_stand WITH (security_invoker='true') AS
 WITH gezahlt AS (
         SELECT rechnungszahlung.rechnung_id,
            sum(rechnungszahlung.betrag) AS betrag,
            count(*) AS anzahl
           FROM kanzlei.rechnungszahlung
          GROUP BY rechnungszahlung.rechnung_id
        ), beleg AS (
         SELECT zahlungsnachweis.rechnung_id,
            sum(zahlungsnachweis.betrag) AS betrag
           FROM kanzlei.zahlungsnachweis
          WHERE (zahlungsnachweis.stufe = 'sicher'::text)
          GROUP BY zahlungsnachweis.rechnung_id
        )
 SELECT r.id,
    r.akte_id,
    r.rechnungsnummer,
    r.bezeichnung,
    r.art,
    r.datum,
    r.faellig_am,
    r.empfaenger_text,
    r.empfaenger_id,
    r.bruttobetrag,
    r.nettobetrag,
    r.ust_betrag,
    r.zahlungsstand,
    r.zahlungsstand_am,
    r.mahnstufe,
    r.storniert_am,
    COALESCE(g.betrag, (0)::numeric) AS gezahlt,
    COALESCE(g.anzahl, (0)::bigint) AS zahlungen,
    round((r.bruttobetrag - COALESCE(g.betrag, (0)::numeric)), 2) AS offen,
    ((r.bruttobetrag > (0)::numeric) AND (NOT r.kein_honorar) AND (r.art <> 'kostenfestsetzung'::text) AND (r.zahlungsstand = ANY (ARRAY['offen'::text, 'teilzahlung'::text, 'gemahnt'::text])) AND (r.storniert_am IS NULL)) AS ist_forderung,
    ((r.bruttobetrag > (0)::numeric) AND (NOT r.kein_honorar) AND (r.art <> 'kostenfestsetzung'::text) AND (r.zahlungsstand = ANY (ARRAY['offen'::text, 'teilzahlung'::text, 'gemahnt'::text])) AND (r.storniert_am IS NULL) AND (r.faellig_am IS NOT NULL) AND (r.faellig_am < CURRENT_DATE)) AS ist_faellig,
        CASE
            WHEN ((r.faellig_am IS NOT NULL) AND (r.bruttobetrag > (0)::numeric) AND (NOT r.kein_honorar) AND (r.zahlungsstand = ANY (ARRAY['offen'::text, 'teilzahlung'::text, 'gemahnt'::text]))) THEN (CURRENT_DATE - r.faellig_am)
            ELSE NULL::integer
        END AS tage_ueberfaellig,
        CASE
            WHEN r.kein_honorar THEN NULL::text
            WHEN (COALESCE(b.betrag, (0)::numeric) >= (r.bruttobetrag - 0.005)) THEN NULL::text
            WHEN ((r.zahlungsstand = 'bezahlt'::text) AND (COALESCE(g.betrag, (0)::numeric) < (r.bruttobetrag - 0.005))) THEN (((('als bezahlt gebucht, aber nur '::text || to_char(GREATEST(COALESCE(g.betrag, (0)::numeric), COALESCE(b.betrag, (0)::numeric)), 'FM999G999D00'::text)) || ' von '::text) || to_char(r.bruttobetrag, 'FM999G999D00'::text)) || ' EUR belegt'::text)
            WHEN ((r.bruttobetrag > (0)::numeric) AND (r.art <> 'kostenfestsetzung'::text) AND (r.zahlungsstand = ANY (ARRAY['offen'::text, 'teilzahlung'::text, 'gemahnt'::text])) AND (COALESCE(g.betrag, (0)::numeric) >= (r.bruttobetrag - 0.005))) THEN 'voll zugeordnet, steht aber noch auf offen'::text
            WHEN ((r.bruttobetrag > (0)::numeric) AND (COALESCE(g.betrag, (0)::numeric) > (r.bruttobetrag + 0.005))) THEN (('zugeordnet sind '::text || to_char((COALESCE(g.betrag, (0)::numeric) - r.bruttobetrag), 'FM999G999D00'::text)) || ' EUR mehr als berechnet'::text)
            ELSE NULL::text
        END AS zu_klaeren,
    COALESCE(b.betrag, (0)::numeric) AS belegt,
    ((r.art = 'kostenfestsetzung'::text) AND (r.bruttobetrag > (0)::numeric) AND (r.zahlungsstand = ANY (ARRAY['offen'::text, 'teilzahlung'::text, 'gemahnt'::text])) AND (r.storniert_am IS NULL)) AS ist_erstattung,
    r.kein_honorar
   FROM ((kanzlei.rechnung r
     LEFT JOIN gezahlt g ON ((g.rechnung_id = r.id)))
     LEFT JOIN beleg b ON ((b.rechnung_id = r.id)));


--
-- Name: referat; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.referat (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kuerzel text NOT NULL,
    bezeichnung text NOT NULL,
    anrede_gericht text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: akte_arbeitsstand; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.akte_arbeitsstand WITH (security_invoker='true') AS
 SELECT a.id,
    a.aktenzeichen,
    a.nummer,
    a.jahr,
    a.altzeichen,
    a.rubrum,
    a.art,
    a.status,
    a.angelegt_am,
    a.abgelegt_am,
    a.ablagenummer,
    a.ablagegrund,
    a.archivbox,
    a.standort,
    a.aufbewahrung_bis,
    a.gegenstand,
    a.streitwert,
    a.referat_id,
    a.sachbearbeiter_id,
    a.ohne_abrechnung,
    a.abrechnung_hinweis,
    r.bezeichnung AS referat,
    m.kuerzel AS sachbearbeiter,
    ( SELECT max(v.zeitpunkt) AS max
           FROM kanzlei.vorgang v
          WHERE ((v.akte_id = a.id) AND (v.geloescht_am IS NULL))) AS letzte_bewegung,
    ( SELECT count(*) AS count
           FROM kanzlei.frist f
          WHERE ((f.akte_id = a.id) AND (f.erledigt_am IS NULL) AND (f.geloescht_am IS NULL))) AS offene_fristen,
    ( SELECT min(f.faellig_am) AS min
           FROM kanzlei.frist f
          WHERE ((f.akte_id = a.id) AND (f.erledigt_am IS NULL) AND (f.geloescht_am IS NULL))) AS naechste_frist,
    ( SELECT count(*) AS count
           FROM kanzlei.aufgabe g
          WHERE ((g.akte_id = a.id) AND (g.erledigt_am IS NULL) AND (g.geloescht_am IS NULL))) AS offene_aufgaben,
    ( SELECT count(*) AS count
           FROM kanzlei.rechnung_stand s
          WHERE ((s.akte_id = a.id) AND s.ist_forderung)) AS offene_posten,
    ( SELECT COALESCE(sum(s.offen), (0)::numeric) AS "coalesce"
           FROM kanzlei.rechnung_stand s
          WHERE ((s.akte_id = a.id) AND s.ist_forderung)) AS offener_betrag
   FROM ((kanzlei.akte a
     LEFT JOIN kanzlei.referat r ON ((r.id = a.referat_id)))
     LEFT JOIN kanzlei.mitarbeiter m ON ((m.id = a.sachbearbeiter_id)))
  WHERE (a.geloescht_am IS NULL);


--
-- Name: akte_beteiligung; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.akte_beteiligung (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    akte_id uuid NOT NULL,
    kontakt_id uuid NOT NULL,
    rolle_id uuid NOT NULL,
    rang integer,
    eigenes_az text,
    vertritt_id uuid,
    betreff text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: aktenordner; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.aktenordner (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    akte_id uuid NOT NULL,
    eltern_id uuid,
    name text NOT NULL,
    sortierung integer,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geloescht_am timestamp with time zone
);


--
-- Name: beteiligungsrolle; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.beteiligungsrolle (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bezeichnung text NOT NULL,
    gegenseite boolean DEFAULT false NOT NULL
);


--
-- Name: akte_dokument; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.akte_dokument WITH (security_invoker='true') AS
 SELECT vd.id AS zuordnung_id,
    d.id AS dokument_id,
    d.dateiname,
    d.endung,
    d.mime_typ,
    d.groesse_bytes,
    d.pfad_original,
    COALESCE(vd.storage_schluessel, d.storage_schluessel) AS storage_schluessel,
    v.id AS vorgang_id,
    v.akte_id,
    v.ordner_id,
    o.name AS fach,
    v.art,
    v.betreff,
    v.zeitpunkt,
    v.richtung,
        CASE
            WHEN (v.richtung = 'ausgang'::text) THEN 'selbst'::text
            WHEN ((rolle.bezeichnung ~~* '%gericht%'::text) OR (rolle.bezeichnung = ANY (ARRAY['Behörde'::text, 'Staatsanwaltschaft'::text])) OR (o.name = 'Gericht'::text)) THEN 'gericht'::text
            WHEN (rolle.gegenseite OR (o.name = 'Gegner'::text)) THEN 'gegner'::text
            WHEN ((rolle.bezeichnung = 'Mandant'::text) OR (o.name = 'Mandantschaft'::text)) THEN 'mandant'::text
            ELSE NULL::text
        END AS von
   FROM ((((kanzlei.vorgang_dokument vd
     JOIN kanzlei.dokument d ON ((d.id = vd.dokument_id)))
     JOIN kanzlei.vorgang v ON ((v.id = vd.vorgang_id)))
     LEFT JOIN kanzlei.aktenordner o ON ((o.id = v.ordner_id)))
     LEFT JOIN LATERAL ( SELECT r.bezeichnung,
            r.gegenseite
           FROM (kanzlei.akte_beteiligung ab
             JOIN kanzlei.beteiligungsrolle r ON ((r.id = ab.rolle_id)))
          WHERE ((ab.akte_id = v.akte_id) AND (ab.kontakt_id = v.kontakt_id))
          ORDER BY (r.bezeichnung = 'Mandant'::text) DESC, r.gegenseite DESC
         LIMIT 1) rolle ON (true))
  WHERE ((v.geloescht_am IS NULL) AND (vd.geloescht_am IS NULL) AND (v.akte_id IS NOT NULL));


--
-- Name: aktenbuchung; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.aktenbuchung (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legacy_bnr bigint,
    akte_id uuid NOT NULL,
    rechnung_id uuid,
    kontakt_id uuid,
    art text NOT NULL,
    buchungsdatum date NOT NULL,
    wertstellung date,
    belegnummer text,
    buchungstext text,
    betrag numeric(12,2) NOT NULL,
    anteil_honorar numeric(12,2),
    anteil_auslagen numeric(12,2),
    anteil_fremdgeld numeric(12,2),
    ust_satz numeric(5,2),
    ust_betrag numeric(12,2),
    erfasst_von uuid,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    vorgang text DEFAULT 'zahlung'::text NOT NULL,
    CONSTRAINT aktenbuchung_art_check CHECK ((art = ANY (ARRAY['honorar'::text, 'auslage'::text, 'fremdgeld'::text, 'vorschuss'::text, 'zahlung'::text, 'sonstiges'::text]))),
    CONSTRAINT aktenbuchung_vorgang_chk CHECK ((vorgang = ANY (ARRAY['rechnungsstellung'::text, 'zahlung'::text, 'anderkonto'::text, 'auslage'::text, 'umbuchung'::text])))
);


--
-- Name: akte_konto; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.akte_konto WITH (security_invoker='true') AS
 WITH r AS (
         SELECT rechnung_stand.akte_id,
            sum(rechnung_stand.bruttobetrag) FILTER (WHERE ((rechnung_stand.art <> 'kostenfestsetzung'::text) AND (NOT rechnung_stand.kein_honorar))) AS berechnet,
            sum(rechnung_stand.gezahlt) FILTER (WHERE ((rechnung_stand.art <> 'kostenfestsetzung'::text) AND (NOT rechnung_stand.kein_honorar))) AS gezahlt,
            sum(
                CASE
                    WHEN (rechnung_stand.ist_forderung AND (rechnung_stand.offen > (0)::numeric)) THEN rechnung_stand.offen
                    ELSE (0)::numeric
                END) AS offen,
            sum(
                CASE
                    WHEN (rechnung_stand.ist_faellig AND (rechnung_stand.offen > (0)::numeric)) THEN rechnung_stand.offen
                    ELSE (0)::numeric
                END) AS faellig,
            sum(
                CASE
                    WHEN ((rechnung_stand.offen < (0)::numeric) AND (rechnung_stand.art <> 'kostenfestsetzung'::text) AND (NOT rechnung_stand.kein_honorar)) THEN (- rechnung_stand.offen)
                    ELSE (0)::numeric
                END) AS guthaben,
            sum(
                CASE
                    WHEN (rechnung_stand.ist_erstattung AND (rechnung_stand.offen > (0)::numeric)) THEN rechnung_stand.offen
                    ELSE (0)::numeric
                END) AS erstattung,
            count(*) FILTER (WHERE rechnung_stand.ist_erstattung) AS erstattungen,
            count(*) FILTER (WHERE (rechnung_stand.ist_forderung AND (rechnung_stand.offen > (0)::numeric))) AS offene_rechnungen,
            count(*) FILTER (WHERE ((rechnung_stand.art <> 'kostenfestsetzung'::text) AND (NOT rechnung_stand.kein_honorar))) AS rechnungen,
            count(*) FILTER (WHERE rechnung_stand.kein_honorar) AS entwuerfe,
            max(
                CASE
                    WHEN rechnung_stand.ist_forderung THEN rechnung_stand.tage_ueberfaellig
                    ELSE NULL::integer
                END) AS tage_ueberfaellig,
            count(*) FILTER (WHERE (rechnung_stand.zu_klaeren IS NOT NULL)) AS zu_klaeren
           FROM kanzlei.rechnung_stand
          WHERE (rechnung_stand.akte_id IS NOT NULL)
          GROUP BY rechnung_stand.akte_id
        ), b AS (
         SELECT aktenbuchung.akte_id,
            sum(COALESCE(aktenbuchung.anteil_honorar, (0)::numeric)) AS honorar,
            sum(COALESCE(aktenbuchung.anteil_auslagen, (0)::numeric)) AS auslagen,
            sum((COALESCE(aktenbuchung.anteil_fremdgeld, (0)::numeric) +
                CASE
                    WHEN (aktenbuchung.vorgang = 'anderkonto'::text) THEN aktenbuchung.betrag
                    ELSE (0)::numeric
                END)) AS fremdgeld,
            count(*) AS buchungen,
            max(aktenbuchung.buchungsdatum) AS letzte_buchung
           FROM kanzlei.aktenbuchung
          GROUP BY aktenbuchung.akte_id
        )
 SELECT a.id AS akte_id,
    a.aktenzeichen,
    a.nummer,
    a.jahr,
    a.rubrum,
    a.status,
    a.ohne_abrechnung,
    COALESCE(r.berechnet, (0)::numeric) AS berechnet,
    COALESCE(r.gezahlt, (0)::numeric) AS gezahlt,
    COALESCE(r.offen, (0)::numeric) AS offen,
    COALESCE(r.faellig, (0)::numeric) AS faellig,
    COALESCE(r.guthaben, (0)::numeric) AS guthaben,
    COALESCE(r.rechnungen, (0)::bigint) AS rechnungen,
    COALESCE(r.offene_rechnungen, (0)::bigint) AS offene_rechnungen,
    r.tage_ueberfaellig,
    COALESCE(r.zu_klaeren, (0)::bigint) AS zu_klaeren,
    COALESCE(b.honorar, (0)::numeric) AS honorar_saldo,
    COALESCE(b.auslagen, (0)::numeric) AS auslagen_saldo,
    COALESCE(b.fremdgeld, (0)::numeric) AS fremdgeld_saldo,
    COALESCE(b.buchungen, (0)::bigint) AS buchungen,
    b.letzte_buchung,
        CASE
            WHEN a.ohne_abrechnung THEN 'ohne_abrechnung'::text
            WHEN (COALESCE(r.rechnungen, (0)::bigint) = 0) THEN 'nicht_berechnet'::text
            WHEN (COALESCE(r.faellig, (0)::numeric) > 0.005) THEN 'faellig'::text
            WHEN (COALESCE(r.offen, (0)::numeric) > 0.005) THEN 'offen'::text
            WHEN (COALESCE(b.fremdgeld, (0)::numeric) > 0.005) THEN 'fremdgeld_offen'::text
            WHEN (COALESCE(r.guthaben, (0)::numeric) > 0.005) THEN 'guthaben'::text
            WHEN (COALESCE(r.erstattung, (0)::numeric) > 0.005) THEN 'erstattung_laeuft'::text
            ELSE 'bezahlt'::text
        END AS zahlungslage,
    COALESCE(r.erstattung, (0)::numeric) AS erstattung,
    COALESCE(r.erstattungen, (0)::bigint) AS erstattungen,
    COALESCE(r.entwuerfe, (0)::bigint) AS entwuerfe
   FROM ((kanzlei.akte a
     LEFT JOIN r ON ((r.akte_id = a.id)))
     LEFT JOIN b ON ((b.akte_id = a.id)));


--
-- Name: termin; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.termin (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    akte_id uuid,
    frist_id uuid,
    betreff text NOT NULL,
    beginnt_am timestamp with time zone NOT NULL,
    endet_am timestamp with time zone,
    ganztaegig boolean DEFAULT false NOT NULL,
    ort text,
    raum text,
    notiz text,
    wahrnehmender_id uuid,
    privat boolean DEFAULT false NOT NULL,
    erledigt_am date,
    externe_id text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    geloescht_am timestamp with time zone,
    CONSTRAINT termin_zeitraum CHECK (((endet_am IS NULL) OR (endet_am >= beginnt_am)))
);


--
-- Name: akte_uebersicht; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.akte_uebersicht WITH (security_invoker='true') AS
 SELECT s.id,
    s.aktenzeichen,
    s.nummer,
    s.jahr,
    s.altzeichen,
    s.rubrum,
    s.art,
    s.status,
    s.angelegt_am,
    s.abgelegt_am,
    s.ablagenummer,
    s.ablagegrund,
    s.archivbox,
    s.standort,
    s.aufbewahrung_bis,
    s.gegenstand,
    s.streitwert,
    s.referat_id,
    s.sachbearbeiter_id,
    s.ohne_abrechnung,
    s.abrechnung_hinweis,
    s.referat,
    s.sachbearbeiter,
    s.letzte_bewegung,
    s.offene_fristen,
    s.naechste_frist,
    s.offene_aufgaben,
    s.offene_posten,
    s.offener_betrag,
    COALESCE(b.mandant, a.bezeichnung_mandant) AS mandant,
    COALESCE(b.gegner, a.bezeichnung_gegner) AS gegner,
    g.gericht,
    g.gericht_zeichen,
    f.bezeichnung AS frist_was,
    t.beginnt_am AS termin_am,
    t.betreff AS termin_was,
    t.ganztaegig AS termin_ganztaegig
   FROM (((((kanzlei.akte_arbeitsstand s
     JOIN kanzlei.akte a ON ((a.id = s.id)))
     LEFT JOIN LATERAL ( SELECT string_agg(kanzlei.anzeigename(k.*), ', '::text ORDER BY ab.rang, k.id) FILTER (WHERE (r.bezeichnung = 'Mandant'::text)) AS mandant,
            string_agg(kanzlei.anzeigename(k.*), ', '::text ORDER BY ab.rang, k.id) FILTER (WHERE (r.bezeichnung = 'Gegner'::text)) AS gegner
           FROM ((kanzlei.akte_beteiligung ab
             JOIN kanzlei.beteiligungsrolle r ON ((r.id = ab.rolle_id)))
             JOIN kanzlei.kontakt k ON ((k.id = ab.kontakt_id)))
          WHERE ((ab.akte_id = s.id) AND (r.bezeichnung = ANY (ARRAY['Mandant'::text, 'Gegner'::text])))) b ON (true))
     LEFT JOIN LATERAL ( SELECT kanzlei.anzeigename(k.*) AS gericht,
            ab.eigenes_az AS gericht_zeichen
           FROM ((kanzlei.akte_beteiligung ab
             JOIN kanzlei.beteiligungsrolle r ON ((r.id = ab.rolle_id)))
             JOIN kanzlei.kontakt k ON ((k.id = ab.kontakt_id)))
          WHERE ((ab.akte_id = s.id) AND ((r.bezeichnung ~~* '%gericht%'::text) OR (r.bezeichnung = ANY (ARRAY['Behörde'::text, 'Staatsanwaltschaft'::text]))))
          ORDER BY (r.bezeichnung ~~* 'Beratungshilfe%'::text), (r.bezeichnung ~~ 'Gericht _. Instanz'::text) DESC, r.bezeichnung DESC
         LIMIT 1) g ON (true))
     LEFT JOIN LATERAL ( SELECT fr.bezeichnung
           FROM kanzlei.frist fr
          WHERE ((fr.akte_id = s.id) AND (fr.erledigt_am IS NULL) AND (fr.geloescht_am IS NULL))
          ORDER BY fr.faellig_am, (fr.typ = 'vorfrist'::text)
         LIMIT 1) f ON (true))
     LEFT JOIN LATERAL ( SELECT te.beginnt_am,
            te.betreff,
            te.ganztaegig
           FROM kanzlei.termin te
          WHERE ((te.akte_id = s.id) AND (te.geloescht_am IS NULL) AND (te.erledigt_am IS NULL) AND (te.beginnt_am >= CURRENT_DATE))
          ORDER BY te.beginnt_am
         LIMIT 1) t ON (true));


--
-- Name: aktenordner_stand; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.aktenordner_stand AS
SELECT
    NULL::uuid AS id,
    NULL::uuid AS akte_id,
    NULL::text AS name,
    NULL::integer AS sortierung,
    NULL::bigint AS dokumente;


--
-- Name: anschrift; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.anschrift (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kontakt_id uuid NOT NULL,
    strasse text,
    plz text,
    ort text,
    land text DEFAULT 'DE'::text NOT NULL,
    postfach text,
    postfach_plz text,
    zusatz text,
    ist_standard boolean DEFAULT false NOT NULL,
    gueltig_von date,
    gueltig_bis date,
    bemerkung text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT anschrift_zeitraum CHECK (((gueltig_bis IS NULL) OR (gueltig_von IS NULL) OR (gueltig_bis >= gueltig_von)))
);


--
-- Name: bankverbindung; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.bankverbindung (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kontakt_id uuid,
    kontoinhaber text,
    iban text,
    bic text,
    bankname text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: dokument_akte; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.dokument_akte AS
SELECT
    NULL::uuid AS dokument_id,
    NULL::uuid AS id,
    NULL::character(64) AS sha256,
    NULL::boolean AS vorhanden,
    NULL::text AS dateiname,
    NULL::text AS endung,
    NULL::bigint AS groesse_bytes,
    NULL::text AS mime_typ,
    NULL::text AS pfad_original,
    NULL::boolean AS ist_platzhalter,
    NULL::uuid AS akte_id,
    NULL::text AS aktenzeichen,
    NULL::text AS altzeichen,
    NULL::text AS rubrum,
    NULL::uuid AS ordner_id,
    NULL::text AS zuordnung_id,
    NULL::text AS storage_schluessel,
    NULL::timestamp with time zone AS zuletzt;


--
-- Name: dokument_ohne_akte; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.dokument_ohne_akte WITH (security_invoker='true') AS
 SELECT id,
    sha256,
    dateiname,
    endung,
    groesse_bytes,
    mime_typ,
    pfad_original,
    vorhanden,
    ist_platzhalter,
    storage_schluessel,
    erstellt_am
   FROM kanzlei.dokument d
  WHERE ((geloescht_am IS NULL) AND (NOT (EXISTS ( SELECT 1
           FROM kanzlei.vorgang_dokument vd
          WHERE ((vd.dokument_id = d.id) AND (vd.geloescht_am IS NULL))))));


--
-- Name: dokument_text; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.dokument_text (
    dokument_id uuid NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    stand text NOT NULL,
    meldung text,
    gelesen_am timestamp with time zone DEFAULT now() NOT NULL,
    suche tsvector GENERATED ALWAYS AS (to_tsvector('german'::regconfig, "left"(text, 400000))) STORED,
    CONSTRAINT dokument_text_stand_check CHECK ((stand = ANY (ARRAY['gelesen'::text, 'erkannt'::text, 'ocr_offen'::text, 'ohne_text'::text, 'fehler'::text])))
);


--
-- Name: forderung; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.forderung (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    akte_id uuid NOT NULL,
    forderungskonto_id uuid,
    schuldner_id uuid,
    art text,
    bezeichnung text,
    betrag numeric(12,2) NOT NULL,
    faellig_ab date,
    zinssatz numeric(6,3),
    zins_ab date,
    zins_bis date,
    restbetrag numeric(12,2),
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: forderungskonto; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.forderungskonto (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    akte_id uuid NOT NULL,
    nummer integer NOT NULL,
    bezeichnung text,
    zinsmethode text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fremdgeldsaldo; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.fremdgeldsaldo WITH (security_invoker='true') AS
 SELECT akte_id,
    aktenzeichen,
    rubrum,
    status,
    fremdgeld_saldo AS saldo,
    letzte_buchung
   FROM kanzlei.akte_konto k
  WHERE (abs(fremdgeld_saldo) > 0.005);


--
-- Name: fristprotokoll; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.fristprotokoll (
    id bigint NOT NULL,
    frist_id uuid NOT NULL,
    zeitpunkt timestamp with time zone DEFAULT now() NOT NULL,
    mitarbeiter_id uuid,
    aktion text NOT NULL,
    feld text,
    vorher text,
    nachher text,
    CONSTRAINT fristprotokoll_aktion_check CHECK ((aktion = ANY (ARRAY['angelegt'::text, 'geaendert'::text, 'gestrichen'::text, 'wiederhergestellt'::text])))
);


--
-- Name: fristenkontrolle; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.fristenkontrolle WITH (security_invoker='true') AS
 SELECT f.id,
    f.akte_id,
    a.aktenzeichen,
    a.rubrum,
    f.typ,
    f.bezeichnung,
    f.beschreibung,
    f.faellig_am,
    f.beginnt_am,
    f.erledigt_am,
    f.erledigungsvermerk,
    f.geloescht_am,
    f.hauptfrist_id,
    f.sachbearbeiter_id,
    m.kuerzel AS sachbearbeiter,
        CASE
            WHEN (f.geloescht_am IS NOT NULL) THEN 'gestrichen'::text
            WHEN (f.erledigt_am IS NOT NULL) THEN 'erledigt'::text
            WHEN (f.faellig_am < CURRENT_DATE) THEN 'ueberfaellig'::text
            ELSE 'offen'::text
        END AS stand,
    ( SELECT count(*) AS count
           FROM kanzlei.fristprotokoll p
          WHERE ((p.frist_id = f.id) AND (p.aktion = 'geaendert'::text) AND (p.feld = 'faellig_am'::text))) AS datum_geaendert,
    ( SELECT p.vorher
           FROM kanzlei.fristprotokoll p
          WHERE ((p.frist_id = f.id) AND (p.feld = 'faellig_am'::text) AND (p.aktion = 'geaendert'::text))
          ORDER BY p.zeitpunkt
         LIMIT 1) AS urspruenglich,
    ( SELECT count(*) AS count
           FROM kanzlei.fristprotokoll p
          WHERE (p.frist_id = f.id)) AS protokollzeilen
   FROM ((kanzlei.frist f
     LEFT JOIN kanzlei.akte a ON ((a.id = f.akte_id)))
     LEFT JOIN kanzlei.mitarbeiter m ON ((m.id = f.sachbearbeiter_id)));


--
-- Name: fristprotokoll_id_seq; Type: SEQUENCE; Schema: kanzlei; Owner: -
--

CREATE SEQUENCE kanzlei.fristprotokoll_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: fristprotokoll_id_seq; Type: SEQUENCE OWNED BY; Schema: kanzlei; Owner: -
--

ALTER SEQUENCE kanzlei.fristprotokoll_id_seq OWNED BY kanzlei.fristprotokoll.id;


--
-- Name: kontaktbeziehung; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.kontaktbeziehung (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    person_id uuid NOT NULL,
    organisation_id uuid NOT NULL,
    "position" text,
    abteilung text,
    bemerkung text,
    von date,
    bis date,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kontaktbeziehung_nicht_selbst CHECK ((person_id <> organisation_id)),
    CONSTRAINT kontaktbeziehung_zeitraum CHECK (((bis IS NULL) OR (von IS NULL) OR (bis >= von)))
);


--
-- Name: kontaktbeziehung_sicht; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.kontaktbeziehung_sicht WITH (security_invoker='true') AS
 SELECT b.id,
    b.person_id,
    b.organisation_id,
    b."position",
    b.abteilung,
    b.bemerkung,
    b.von,
    b.bis,
    p.typ AS person_typ,
    p.titel AS person_titel,
    p.vorname AS person_vorname,
    p.nachname AS person_nachname,
    p.firmenname AS person_firmenname,
    p.suchname AS person_suchname,
    o.firmenname AS org_firmenname,
    o.rechtsform AS org_rechtsform,
    o.nachname AS org_nachname,
    o.suchname AS org_suchname
   FROM ((kanzlei.kontaktbeziehung b
     JOIN kanzlei.kontakt p ON ((p.id = b.person_id)))
     JOIN kanzlei.kontakt o ON ((o.id = b.organisation_id)))
  WHERE ((p.geloescht_am IS NULL) AND (o.geloescht_am IS NULL));


--
-- Name: kontaktweg; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.kontaktweg (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kontakt_id uuid NOT NULL,
    typ text NOT NULL,
    wert text NOT NULL,
    wert_normalisiert text,
    bezeichnung text,
    ist_standard boolean DEFAULT false NOT NULL,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kontaktweg_typ_check CHECK ((typ = ANY (ARRAY['telefon'::text, 'mobil'::text, 'fax'::text, 'email'::text, 'web'::text, 'bea'::text, 'sonstiges'::text])))
);


--
-- Name: mahnverfahren; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.mahnverfahren (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    akte_id uuid NOT NULL,
    mahngericht text,
    geschaeftsnummer text,
    antrag_am date,
    zugestellt_am date,
    widerspruch_am date,
    vollstreckungsbescheid_am date,
    gerichtskosten numeric(12,2),
    anwaltsgebuehren numeric(12,2),
    status text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: mahnverfahren_beteiligter; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.mahnverfahren_beteiligter (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    mahnverfahren_id uuid NOT NULL,
    rolle text NOT NULL,
    kontakt_id uuid,
    name text,
    strasse text,
    plz text,
    ort text,
    laufende_nummer integer,
    CONSTRAINT mahnverfahren_beteiligter_rolle_check CHECK ((rolle = ANY (ARRAY['antragsteller'::text, 'antragsgegner'::text, 'prozessbevollmaechtigter'::text])))
);


--
-- Name: nachricht; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.nachricht (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vorgang_id uuid,
    akte_id uuid,
    kanal text NOT NULL,
    richtung text NOT NULL,
    betreff text,
    gesendet_am timestamp with time zone,
    empfangen_am timestamp with time zone,
    absender text,
    status text,
    signiert boolean DEFAULT false NOT NULL,
    dokument_id uuid,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    gesichtet_am timestamp with time zone,
    gesichtet_von uuid,
    CONSTRAINT nachricht_kanal_check CHECK ((kanal = ANY (ARRAY['email'::text, 'bea'::text, 'egvp'::text, 'brief'::text, 'fax'::text, 'telefon'::text, 'sonstiges'::text]))),
    CONSTRAINT nachricht_richtung_check CHECK ((richtung = ANY (ARRAY['eingang'::text, 'ausgang'::text])))
);


--
-- Name: nachricht_adressat; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.nachricht_adressat (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nachricht_id uuid NOT NULL,
    art text NOT NULL,
    anzeigename text,
    adresse text,
    kontakt_id uuid,
    CONSTRAINT nachricht_adressat_art_check CHECK ((art = ANY (ARRAY['an'::text, 'cc'::text, 'bcc'::text])))
);


--
-- Name: papierkorb; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.papierkorb WITH (security_invoker='true') AS
 SELECT 'zuordnung'::text AS art,
    vd.id AS schluessel,
    vd.dokument_id,
    vd.storage_schluessel,
    vd.geloescht_am,
    m.kuerzel AS geloescht_durch,
    d.dateiname,
    d.groesse_bytes,
    d.mime_typ,
    v.akte_id,
    a.aktenzeichen,
    a.rubrum,
    v.art AS vorgang_art,
    o.name AS fach,
    kanzlei.ablagepfad(v.akte_id, v.ordner_id, d.dateiname) AS zurueck_pfad
   FROM (((((kanzlei.vorgang_dokument vd
     JOIN kanzlei.dokument d ON ((d.id = vd.dokument_id)))
     JOIN kanzlei.vorgang v ON ((v.id = vd.vorgang_id)))
     LEFT JOIN kanzlei.akte a ON ((a.id = v.akte_id)))
     LEFT JOIN kanzlei.aktenordner o ON ((o.id = v.ordner_id)))
     LEFT JOIN kanzlei.mitarbeiter m ON ((m.id = vd.geloescht_von)))
  WHERE (vd.geloescht_am IS NOT NULL)
UNION ALL
 SELECT 'dokument'::text AS art,
    d.id AS schluessel,
    d.id AS dokument_id,
    d.storage_schluessel,
    d.geloescht_am,
    m.kuerzel AS geloescht_durch,
    d.dateiname,
    d.groesse_bytes,
    d.mime_typ,
    NULL::uuid AS akte_id,
    NULL::text AS aktenzeichen,
    NULL::text AS rubrum,
    NULL::text AS vorgang_art,
    NULL::text AS fach,
    format('posteingang/%s/%s'::text, d.id, COALESCE(kanzlei.pfadtauglich(d.dateiname), 'ohne_namen'::text)) AS zurueck_pfad
   FROM (kanzlei.dokument d
     LEFT JOIN kanzlei.mitarbeiter m ON ((m.id = d.geloescht_von)))
  WHERE (d.geloescht_am IS NOT NULL);


--
-- Name: rechnungsposition; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.rechnungsposition (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rechnung_id uuid NOT NULL,
    "position" integer NOT NULL,
    vv_nummer text,
    bezeichnung text NOT NULL,
    gegenstandswert numeric(12,2),
    satz numeric(6,2),
    anzahl numeric(8,2),
    betrag numeric(12,2) NOT NULL,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: text_offen; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.text_offen WITH (security_invoker='true') AS
 SELECT d.id,
    d.dateiname,
    lower(d.endung) AS endung,
    d.groesse_bytes,
    t.stand,
    COALESCE(z.storage_schluessel, d.storage_schluessel) AS storage_schluessel,
    COALESCE(z.laufend, false) AS laufend
   FROM ((kanzlei.dokument d
     LEFT JOIN kanzlei.dokument_text t ON ((t.dokument_id = d.id)))
     LEFT JOIN LATERAL ( SELECT min(vd.storage_schluessel) AS storage_schluessel,
            bool_or((a.status <> 'abgelegt'::text)) AS laufend
           FROM ((kanzlei.vorgang_dokument vd
             JOIN kanzlei.vorgang v ON ((v.id = vd.vorgang_id)))
             LEFT JOIN kanzlei.akte a ON ((a.id = v.akte_id)))
          WHERE ((vd.dokument_id = d.id) AND (vd.geloescht_am IS NULL))) z ON (true))
  WHERE (((t.dokument_id IS NULL) OR (t.stand = 'ocr_offen'::text)) AND (COALESCE(z.storage_schluessel, d.storage_schluessel) IS NOT NULL) AND (d.geloescht_am IS NULL));


--
-- Name: verwaister_platzhalter; Type: VIEW; Schema: kanzlei; Owner: -
--

CREATE VIEW kanzlei.verwaister_platzhalter AS
 SELECT name,
    ((metadata ->> 'size'::text))::bigint AS groesse_bytes
   FROM storage.objects o
  WHERE ((bucket_id = 'akten'::text) AND (name ~~ 'sha256/%'::text) AND (NOT (EXISTS ( SELECT 1
           FROM kanzlei.dokument d
          WHERE (d.storage_schluessel = o.name)))) AND (NOT (EXISTS ( SELECT 1
           FROM kanzlei.vorgang_dokument v
          WHERE (v.storage_schluessel = o.name)))));


--
-- Name: vollstreckungstitel; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.vollstreckungstitel (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    forderungskonto_id uuid,
    akte_id uuid NOT NULL,
    art text,
    aussteller text,
    geschaeftszeichen text,
    datum date,
    bezeichnung text,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: zeiterfassung; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.zeiterfassung (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    akte_id uuid NOT NULL,
    kontakt_id uuid,
    mitarbeiter_id uuid NOT NULL,
    datum date NOT NULL,
    beginn time without time zone,
    ende time without time zone,
    dauer_minuten integer,
    taetigkeit text NOT NULL,
    stundensatz numeric(8,2),
    betrag numeric(12,2),
    abrechenbar boolean DEFAULT true NOT NULL,
    rechnung_id uuid,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL,
    geaendert_am timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT zeiterfassung_dauer_minuten_check CHECK (((dauer_minuten IS NULL) OR (dauer_minuten > 0)))
);


--
-- Name: zv_massnahme; Type: TABLE; Schema: kanzlei; Owner: -
--

CREATE TABLE kanzlei.zv_massnahme (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    akte_id uuid NOT NULL,
    schuldner_id uuid,
    bezeichnung text NOT NULL,
    datum date,
    gegenstandswert numeric(12,2),
    gebuehren numeric(12,2),
    auslagen numeric(12,2),
    gerichtskosten numeric(12,2),
    summe numeric(12,2),
    abgerechnet boolean DEFAULT false NOT NULL,
    erstellt_am timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: aenderungsprotokoll id; Type: DEFAULT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aenderungsprotokoll ALTER COLUMN id SET DEFAULT nextval('kanzlei.aenderungsprotokoll_id_seq'::regclass);


--
-- Name: fristprotokoll id; Type: DEFAULT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.fristprotokoll ALTER COLUMN id SET DEFAULT nextval('kanzlei.fristprotokoll_id_seq'::regclass);


--
-- Name: aenderungsprotokoll aenderungsprotokoll_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aenderungsprotokoll
    ADD CONSTRAINT aenderungsprotokoll_pkey PRIMARY KEY (id);


--
-- Name: akte akte_ablagenummer_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte
    ADD CONSTRAINT akte_ablagenummer_key UNIQUE (ablagenummer);


--
-- Name: akte akte_aktenzeichen_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte
    ADD CONSTRAINT akte_aktenzeichen_key UNIQUE (aktenzeichen);


--
-- Name: akte_beteiligung akte_beteiligung_akte_id_kontakt_id_rolle_id_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte_beteiligung
    ADD CONSTRAINT akte_beteiligung_akte_id_kontakt_id_rolle_id_key UNIQUE (akte_id, kontakt_id, rolle_id);


--
-- Name: akte_beteiligung akte_beteiligung_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte_beteiligung
    ADD CONSTRAINT akte_beteiligung_pkey PRIMARY KEY (id);


--
-- Name: akte akte_kurzfassung_eindeutig; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte
    ADD CONSTRAINT akte_kurzfassung_eindeutig UNIQUE (jahr, nummer);


--
-- Name: akte akte_legacy_nr_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte
    ADD CONSTRAINT akte_legacy_nr_key UNIQUE (legacy_nr);


--
-- Name: akte akte_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte
    ADD CONSTRAINT akte_pkey PRIMARY KEY (id);


--
-- Name: aktenbuchung aktenbuchung_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aktenbuchung
    ADD CONSTRAINT aktenbuchung_pkey PRIMARY KEY (id);


--
-- Name: aktenordner aktenordner_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aktenordner
    ADD CONSTRAINT aktenordner_pkey PRIMARY KEY (id);


--
-- Name: anschrift anschrift_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.anschrift
    ADD CONSTRAINT anschrift_pkey PRIMARY KEY (id);


--
-- Name: aufgabe aufgabe_legacy_frnr_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aufgabe
    ADD CONSTRAINT aufgabe_legacy_frnr_key UNIQUE (legacy_frnr);


--
-- Name: aufgabe aufgabe_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aufgabe
    ADD CONSTRAINT aufgabe_pkey PRIMARY KEY (id);


--
-- Name: bankverbindung bankverbindung_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.bankverbindung
    ADD CONSTRAINT bankverbindung_pkey PRIMARY KEY (id);


--
-- Name: beteiligungsrolle beteiligungsrolle_bezeichnung_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.beteiligungsrolle
    ADD CONSTRAINT beteiligungsrolle_bezeichnung_key UNIQUE (bezeichnung);


--
-- Name: beteiligungsrolle beteiligungsrolle_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.beteiligungsrolle
    ADD CONSTRAINT beteiligungsrolle_pkey PRIMARY KEY (id);


--
-- Name: dokument dokument_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.dokument
    ADD CONSTRAINT dokument_pkey PRIMARY KEY (id);


--
-- Name: dokument dokument_sha256_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.dokument
    ADD CONSTRAINT dokument_sha256_key UNIQUE (sha256);


--
-- Name: dokument_text dokument_text_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.dokument_text
    ADD CONSTRAINT dokument_text_pkey PRIMARY KEY (dokument_id);


--
-- Name: forderung forderung_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.forderung
    ADD CONSTRAINT forderung_pkey PRIMARY KEY (id);


--
-- Name: forderungskonto forderungskonto_akte_id_nummer_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.forderungskonto
    ADD CONSTRAINT forderungskonto_akte_id_nummer_key UNIQUE (akte_id, nummer);


--
-- Name: forderungskonto forderungskonto_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.forderungskonto
    ADD CONSTRAINT forderungskonto_pkey PRIMARY KEY (id);


--
-- Name: frist frist_legacy_frnr_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.frist
    ADD CONSTRAINT frist_legacy_frnr_key UNIQUE (legacy_frnr);


--
-- Name: frist frist_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.frist
    ADD CONSTRAINT frist_pkey PRIMARY KEY (id);


--
-- Name: fristprotokoll fristprotokoll_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.fristprotokoll
    ADD CONSTRAINT fristprotokoll_pkey PRIMARY KEY (id);


--
-- Name: kontakt kontakt_legacy_betnr_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontakt
    ADD CONSTRAINT kontakt_legacy_betnr_key UNIQUE (legacy_betnr);


--
-- Name: kontakt kontakt_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontakt
    ADD CONSTRAINT kontakt_pkey PRIMARY KEY (id);


--
-- Name: kontaktbeziehung kontaktbeziehung_person_id_organisation_id_position_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontaktbeziehung
    ADD CONSTRAINT kontaktbeziehung_person_id_organisation_id_position_key UNIQUE (person_id, organisation_id, "position");


--
-- Name: kontaktbeziehung kontaktbeziehung_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontaktbeziehung
    ADD CONSTRAINT kontaktbeziehung_pkey PRIMARY KEY (id);


--
-- Name: kontaktweg kontaktweg_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontaktweg
    ADD CONSTRAINT kontaktweg_pkey PRIMARY KEY (id);


--
-- Name: mahnverfahren_beteiligter mahnverfahren_beteiligter_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mahnverfahren_beteiligter
    ADD CONSTRAINT mahnverfahren_beteiligter_pkey PRIMARY KEY (id);


--
-- Name: mahnverfahren mahnverfahren_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mahnverfahren
    ADD CONSTRAINT mahnverfahren_pkey PRIMARY KEY (id);


--
-- Name: mitarbeiter mitarbeiter_auth_user_id_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mitarbeiter
    ADD CONSTRAINT mitarbeiter_auth_user_id_key UNIQUE (auth_user_id);


--
-- Name: mitarbeiter mitarbeiter_kuerzel_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mitarbeiter
    ADD CONSTRAINT mitarbeiter_kuerzel_key UNIQUE (kuerzel);


--
-- Name: mitarbeiter mitarbeiter_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mitarbeiter
    ADD CONSTRAINT mitarbeiter_pkey PRIMARY KEY (id);


--
-- Name: nachricht_adressat nachricht_adressat_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.nachricht_adressat
    ADD CONSTRAINT nachricht_adressat_pkey PRIMARY KEY (id);


--
-- Name: nachricht nachricht_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.nachricht
    ADD CONSTRAINT nachricht_pkey PRIMARY KEY (id);


--
-- Name: rechnung rechnung_legacy_knr_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnung
    ADD CONSTRAINT rechnung_legacy_knr_key UNIQUE (legacy_knr);


--
-- Name: rechnung rechnung_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnung
    ADD CONSTRAINT rechnung_pkey PRIMARY KEY (id);


--
-- Name: rechnung rechnung_rechnungsnummer_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnung
    ADD CONSTRAINT rechnung_rechnungsnummer_key UNIQUE (rechnungsnummer);


--
-- Name: rechnungsposition rechnungsposition_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnungsposition
    ADD CONSTRAINT rechnungsposition_pkey PRIMARY KEY (id);


--
-- Name: rechnungsposition rechnungsposition_rechnung_id_position_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnungsposition
    ADD CONSTRAINT rechnungsposition_rechnung_id_position_key UNIQUE (rechnung_id, "position");


--
-- Name: rechnungszahlung rechnungszahlung_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnungszahlung
    ADD CONSTRAINT rechnungszahlung_pkey PRIMARY KEY (id);


--
-- Name: referat referat_kuerzel_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.referat
    ADD CONSTRAINT referat_kuerzel_key UNIQUE (kuerzel);


--
-- Name: referat referat_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.referat
    ADD CONSTRAINT referat_pkey PRIMARY KEY (id);


--
-- Name: termin termin_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.termin
    ADD CONSTRAINT termin_pkey PRIMARY KEY (id);


--
-- Name: vollstreckungstitel vollstreckungstitel_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vollstreckungstitel
    ADD CONSTRAINT vollstreckungstitel_pkey PRIMARY KEY (id);


--
-- Name: vorgang_dokument vorgang_dokument_id_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang_dokument
    ADD CONSTRAINT vorgang_dokument_id_key UNIQUE (id);


--
-- Name: vorgang_dokument vorgang_dokument_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang_dokument
    ADD CONSTRAINT vorgang_dokument_pkey PRIMARY KEY (vorgang_id, dokument_id);


--
-- Name: vorgang vorgang_legacy_hnr_key; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang
    ADD CONSTRAINT vorgang_legacy_hnr_key UNIQUE (legacy_hnr);


--
-- Name: vorgang vorgang_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang
    ADD CONSTRAINT vorgang_pkey PRIMARY KEY (id);


--
-- Name: zahlungsnachweis zahlungsnachweis_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zahlungsnachweis
    ADD CONSTRAINT zahlungsnachweis_pkey PRIMARY KEY (id);


--
-- Name: zeiterfassung zeiterfassung_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zeiterfassung
    ADD CONSTRAINT zeiterfassung_pkey PRIMARY KEY (id);


--
-- Name: zv_massnahme zv_massnahme_pkey; Type: CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zv_massnahme
    ADD CONSTRAINT zv_massnahme_pkey PRIMARY KEY (id);


--
-- Name: aenderungsprotokoll_akte_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aenderungsprotokoll_akte_idx ON kanzlei.aenderungsprotokoll USING btree (akte_id);


--
-- Name: aenderungsprotokoll_zeit_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aenderungsprotokoll_zeit_idx ON kanzlei.aenderungsprotokoll USING btree (zeitpunkt);


--
-- Name: akte_altzeichen_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX akte_altzeichen_idx ON kanzlei.akte USING btree (lower(altzeichen));


--
-- Name: akte_beteiligung_akte_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX akte_beteiligung_akte_idx ON kanzlei.akte_beteiligung USING btree (akte_id);


--
-- Name: akte_beteiligung_kontakt_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX akte_beteiligung_kontakt_idx ON kanzlei.akte_beteiligung USING btree (kontakt_id);


--
-- Name: akte_kurz_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX akte_kurz_idx ON kanzlei.akte USING btree (jahr DESC, nummer DESC);


--
-- Name: akte_ohne_abrechnung_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX akte_ohne_abrechnung_idx ON kanzlei.akte USING btree (ohne_abrechnung) WHERE ohne_abrechnung;


--
-- Name: akte_referat_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX akte_referat_idx ON kanzlei.akte USING btree (referat_id);


--
-- Name: akte_sachbearbeiter_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX akte_sachbearbeiter_idx ON kanzlei.akte USING btree (sachbearbeiter_id);


--
-- Name: akte_status_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX akte_status_idx ON kanzlei.akte USING btree (status) WHERE (geloescht_am IS NULL);


--
-- Name: aktenbuchung_akte_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aktenbuchung_akte_idx ON kanzlei.aktenbuchung USING btree (akte_id);


--
-- Name: aktenbuchung_datum_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aktenbuchung_datum_idx ON kanzlei.aktenbuchung USING btree (buchungsdatum);


--
-- Name: aktenbuchung_rechnung_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aktenbuchung_rechnung_idx ON kanzlei.aktenbuchung USING btree (rechnung_id) WHERE (rechnung_id IS NOT NULL);


--
-- Name: aktenbuchung_vorgang_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aktenbuchung_vorgang_idx ON kanzlei.aktenbuchung USING btree (vorgang);


--
-- Name: aktenordner_akte_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aktenordner_akte_idx ON kanzlei.aktenordner USING btree (akte_id);


--
-- Name: anschrift_kontakt_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX anschrift_kontakt_idx ON kanzlei.anschrift USING btree (kontakt_id);


--
-- Name: aufgabe_akte_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aufgabe_akte_idx ON kanzlei.aufgabe USING btree (akte_id);


--
-- Name: aufgabe_faellig_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX aufgabe_faellig_idx ON kanzlei.aufgabe USING btree (faellig_am) WHERE (erledigt_am IS NULL);


--
-- Name: dokument_papierkorb_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX dokument_papierkorb_idx ON kanzlei.dokument USING btree (geloescht_am DESC) WHERE (geloescht_am IS NOT NULL);


--
-- Name: dokument_storage_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX dokument_storage_idx ON kanzlei.dokument USING btree (storage_schluessel) WHERE (storage_schluessel IS NOT NULL);


--
-- Name: dokument_text_suche_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX dokument_text_suche_idx ON kanzlei.dokument_text USING gin (suche);


--
-- Name: frist_akte_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX frist_akte_idx ON kanzlei.frist USING btree (akte_id);


--
-- Name: frist_faellig_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX frist_faellig_idx ON kanzlei.frist USING btree (faellig_am) WHERE (erledigt_am IS NULL);


--
-- Name: fristprotokoll_frist_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX fristprotokoll_frist_idx ON kanzlei.fristprotokoll USING btree (frist_id, zeitpunkt DESC);


--
-- Name: fristprotokoll_zeit_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX fristprotokoll_zeit_idx ON kanzlei.fristprotokoll USING btree (zeitpunkt DESC);


--
-- Name: kontakt_firmenname_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX kontakt_firmenname_idx ON kanzlei.kontakt USING btree (lower(firmenname));


--
-- Name: kontakt_nachname_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX kontakt_nachname_idx ON kanzlei.kontakt USING btree (lower(nachname));


--
-- Name: kontaktbeziehung_org_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX kontaktbeziehung_org_idx ON kanzlei.kontaktbeziehung USING btree (organisation_id);


--
-- Name: kontaktbeziehung_person_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX kontaktbeziehung_person_idx ON kanzlei.kontaktbeziehung USING btree (person_id);


--
-- Name: kontaktweg_kontakt_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX kontaktweg_kontakt_idx ON kanzlei.kontaktweg USING btree (kontakt_id);


--
-- Name: nachricht_akte_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX nachricht_akte_idx ON kanzlei.nachricht USING btree (akte_id);


--
-- Name: nachricht_posteingang_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX nachricht_posteingang_idx ON kanzlei.nachricht USING btree (empfangen_am DESC NULLS LAST) WHERE ((richtung = 'eingang'::text) AND (gesichtet_am IS NULL));


--
-- Name: rechnungszahlung_buchung_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX rechnungszahlung_buchung_idx ON kanzlei.rechnungszahlung USING btree (buchung_id);


--
-- Name: rechnungszahlung_rechnung_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX rechnungszahlung_rechnung_idx ON kanzlei.rechnungszahlung USING btree (rechnung_id);


--
-- Name: vorgang_akte_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX vorgang_akte_idx ON kanzlei.vorgang USING btree (akte_id);


--
-- Name: vorgang_dokument_dokument_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX vorgang_dokument_dokument_idx ON kanzlei.vorgang_dokument USING btree (dokument_id);


--
-- Name: vorgang_dokument_papierkorb_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX vorgang_dokument_papierkorb_idx ON kanzlei.vorgang_dokument USING btree (geloescht_am DESC) WHERE (geloescht_am IS NOT NULL);


--
-- Name: vorgang_ordner_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX vorgang_ordner_idx ON kanzlei.vorgang USING btree (ordner_id) WHERE (ordner_id IS NOT NULL);


--
-- Name: vorgang_zeitpunkt_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX vorgang_zeitpunkt_idx ON kanzlei.vorgang USING btree (zeitpunkt);


--
-- Name: zahlungsnachweis_beleg_uidx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE UNIQUE INDEX zahlungsnachweis_beleg_uidx ON kanzlei.zahlungsnachweis USING btree (rechnung_id, quelle, fremd_id);


--
-- Name: zahlungsnachweis_rechnung_idx; Type: INDEX; Schema: kanzlei; Owner: -
--

CREATE INDEX zahlungsnachweis_rechnung_idx ON kanzlei.zahlungsnachweis USING btree (rechnung_id);


--
-- Name: aktenordner_stand _RETURN; Type: RULE; Schema: kanzlei; Owner: -
--

CREATE OR REPLACE VIEW kanzlei.aktenordner_stand WITH (security_invoker='true') AS
 SELECT o.id,
    o.akte_id,
    o.name,
    o.sortierung,
    count(DISTINCT vd.dokument_id) AS dokumente
   FROM ((kanzlei.aktenordner o
     LEFT JOIN kanzlei.vorgang v ON (((v.ordner_id = o.id) AND (v.geloescht_am IS NULL))))
     LEFT JOIN kanzlei.vorgang_dokument vd ON ((vd.vorgang_id = v.id)))
  WHERE (o.geloescht_am IS NULL)
  GROUP BY o.id;


--
-- Name: dokument_akte _RETURN; Type: RULE; Schema: kanzlei; Owner: -
--

CREATE OR REPLACE VIEW kanzlei.dokument_akte WITH (security_invoker='true') AS
 SELECT d.id AS dokument_id,
    d.id,
    d.sha256,
    d.vorhanden,
    d.dateiname,
    d.endung,
    d.groesse_bytes,
    d.mime_typ,
    d.pfad_original,
    d.ist_platzhalter,
    a.id AS akte_id,
    a.aktenzeichen,
    a.altzeichen,
    a.rubrum,
    v.ordner_id,
    min((vd.id)::text) AS zuordnung_id,
    min(vd.storage_schluessel) AS storage_schluessel,
    max(v.zeitpunkt) AS zuletzt
   FROM (((kanzlei.dokument d
     JOIN kanzlei.vorgang_dokument vd ON ((vd.dokument_id = d.id)))
     JOIN kanzlei.vorgang v ON ((v.id = vd.vorgang_id)))
     JOIN kanzlei.akte a ON ((a.id = v.akte_id)))
  WHERE ((v.geloescht_am IS NULL) AND (a.geloescht_am IS NULL) AND (vd.geloescht_am IS NULL))
  GROUP BY d.id, a.id, v.ordner_id;


--
-- Name: akte akte_abrechnung; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER akte_abrechnung BEFORE INSERT OR UPDATE OF status ON kanzlei.akte FOR EACH ROW EXECUTE FUNCTION kanzlei.akte_abrechnung_pruefen();


--
-- Name: akte_beteiligung akte_beteiligung_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER akte_beteiligung_geaendert BEFORE UPDATE ON kanzlei.akte_beteiligung FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: akte akte_faecher; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER akte_faecher AFTER INSERT ON kanzlei.akte FOR EACH ROW EXECUTE FUNCTION kanzlei.akte_faecher_anlegen();


--
-- Name: akte akte_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER akte_geaendert BEFORE UPDATE ON kanzlei.akte FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: akte akte_nummer; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER akte_nummer BEFORE INSERT ON kanzlei.akte FOR EACH ROW EXECUTE FUNCTION kanzlei.akte_nummer_vergeben();


--
-- Name: akte akte_nummer_fest; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER akte_nummer_fest BEFORE UPDATE ON kanzlei.akte FOR EACH ROW EXECUTE FUNCTION kanzlei.akte_nummer_festhalten();


--
-- Name: aktenbuchung aktenbuchung_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER aktenbuchung_geaendert BEFORE UPDATE ON kanzlei.aktenbuchung FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: anschrift anschrift_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER anschrift_geaendert BEFORE UPDATE ON kanzlei.anschrift FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: aufgabe aufgabe_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER aufgabe_geaendert BEFORE UPDATE ON kanzlei.aufgabe FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: bankverbindung bankverbindung_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER bankverbindung_geaendert BEFORE UPDATE ON kanzlei.bankverbindung FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: dokument dokument_papierkorbpflicht; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER dokument_papierkorbpflicht BEFORE DELETE ON kanzlei.dokument FOR EACH ROW EXECUTE FUNCTION kanzlei.dokument_nur_aus_papierkorb();


--
-- Name: forderung forderung_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER forderung_geaendert BEFORE UPDATE ON kanzlei.forderung FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: frist frist_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER frist_geaendert BEFORE UPDATE ON kanzlei.frist FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: frist frist_protokoll; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER frist_protokoll AFTER INSERT OR UPDATE ON kanzlei.frist FOR EACH ROW EXECUTE FUNCTION kanzlei.frist_protokollieren();


--
-- Name: frist frist_streichpflicht; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER frist_streichpflicht BEFORE DELETE ON kanzlei.frist FOR EACH ROW EXECUTE FUNCTION kanzlei.frist_nicht_loeschen();


--
-- Name: kontakt kontakt_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER kontakt_geaendert BEFORE UPDATE ON kanzlei.kontakt FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: kontaktbeziehung kontaktbeziehung_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER kontaktbeziehung_geaendert BEFORE UPDATE ON kanzlei.kontaktbeziehung FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: kontaktweg kontaktweg_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER kontaktweg_geaendert BEFORE UPDATE ON kanzlei.kontaktweg FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: mahnverfahren mahnverfahren_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER mahnverfahren_geaendert BEFORE UPDATE ON kanzlei.mahnverfahren FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: mitarbeiter mitarbeiter_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER mitarbeiter_geaendert BEFORE UPDATE ON kanzlei.mitarbeiter FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: rechnung rechnung_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER rechnung_geaendert BEFORE UPDATE ON kanzlei.rechnung FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: rechnung rechnung_stand_nachziehen; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER rechnung_stand_nachziehen AFTER INSERT OR DELETE OR UPDATE OF zahlungsstand, storniert_am, bruttobetrag, art, akte_id ON kanzlei.rechnung FOR EACH ROW EXECUTE FUNCTION kanzlei.zahlung_stand_nachziehen();


--
-- Name: referat referat_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER referat_geaendert BEFORE UPDATE ON kanzlei.referat FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: termin termin_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER termin_geaendert BEFORE UPDATE ON kanzlei.termin FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: vorgang vorgang_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER vorgang_geaendert BEFORE UPDATE ON kanzlei.vorgang FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: rechnungszahlung zahlung_stand; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER zahlung_stand AFTER INSERT OR DELETE OR UPDATE ON kanzlei.rechnungszahlung FOR EACH ROW EXECUTE FUNCTION kanzlei.zahlung_stand_nachziehen();


--
-- Name: zeiterfassung zeiterfassung_geaendert; Type: TRIGGER; Schema: kanzlei; Owner: -
--

CREATE TRIGGER zeiterfassung_geaendert BEFORE UPDATE ON kanzlei.zeiterfassung FOR EACH ROW EXECUTE FUNCTION kanzlei.setze_geaendert_am();


--
-- Name: aenderungsprotokoll aenderungsprotokoll_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aenderungsprotokoll
    ADD CONSTRAINT aenderungsprotokoll_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id);


--
-- Name: aenderungsprotokoll aenderungsprotokoll_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aenderungsprotokoll
    ADD CONSTRAINT aenderungsprotokoll_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: aenderungsprotokoll aenderungsprotokoll_mitarbeiter_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aenderungsprotokoll
    ADD CONSTRAINT aenderungsprotokoll_mitarbeiter_id_fkey FOREIGN KEY (mitarbeiter_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: akte_beteiligung akte_beteiligung_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte_beteiligung
    ADD CONSTRAINT akte_beteiligung_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: akte_beteiligung akte_beteiligung_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte_beteiligung
    ADD CONSTRAINT akte_beteiligung_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: akte_beteiligung akte_beteiligung_rolle_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte_beteiligung
    ADD CONSTRAINT akte_beteiligung_rolle_id_fkey FOREIGN KEY (rolle_id) REFERENCES kanzlei.beteiligungsrolle(id);


--
-- Name: akte_beteiligung akte_beteiligung_vertritt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte_beteiligung
    ADD CONSTRAINT akte_beteiligung_vertritt_id_fkey FOREIGN KEY (vertritt_id) REFERENCES kanzlei.akte_beteiligung(id);


--
-- Name: akte akte_referat_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte
    ADD CONSTRAINT akte_referat_id_fkey FOREIGN KEY (referat_id) REFERENCES kanzlei.referat(id);


--
-- Name: akte akte_sachbearbeiter_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.akte
    ADD CONSTRAINT akte_sachbearbeiter_id_fkey FOREIGN KEY (sachbearbeiter_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: aktenbuchung aktenbuchung_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aktenbuchung
    ADD CONSTRAINT aktenbuchung_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE RESTRICT;


--
-- Name: aktenbuchung aktenbuchung_erfasst_von_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aktenbuchung
    ADD CONSTRAINT aktenbuchung_erfasst_von_fkey FOREIGN KEY (erfasst_von) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: aktenbuchung aktenbuchung_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aktenbuchung
    ADD CONSTRAINT aktenbuchung_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: aktenbuchung aktenbuchung_rechnung_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aktenbuchung
    ADD CONSTRAINT aktenbuchung_rechnung_id_fkey FOREIGN KEY (rechnung_id) REFERENCES kanzlei.rechnung(id) ON DELETE SET NULL;


--
-- Name: aktenordner aktenordner_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aktenordner
    ADD CONSTRAINT aktenordner_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: aktenordner aktenordner_eltern_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aktenordner
    ADD CONSTRAINT aktenordner_eltern_id_fkey FOREIGN KEY (eltern_id) REFERENCES kanzlei.aktenordner(id) ON DELETE CASCADE;


--
-- Name: anschrift anschrift_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.anschrift
    ADD CONSTRAINT anschrift_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id) ON DELETE CASCADE;


--
-- Name: aufgabe aufgabe_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aufgabe
    ADD CONSTRAINT aufgabe_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: aufgabe aufgabe_erledigt_von_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aufgabe
    ADD CONSTRAINT aufgabe_erledigt_von_fkey FOREIGN KEY (erledigt_von) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: aufgabe aufgabe_frist_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aufgabe
    ADD CONSTRAINT aufgabe_frist_id_fkey FOREIGN KEY (frist_id) REFERENCES kanzlei.frist(id) ON DELETE SET NULL;


--
-- Name: aufgabe aufgabe_vorgang_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aufgabe
    ADD CONSTRAINT aufgabe_vorgang_id_fkey FOREIGN KEY (vorgang_id) REFERENCES kanzlei.vorgang(id) ON DELETE SET NULL;


--
-- Name: aufgabe aufgabe_zustaendig_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.aufgabe
    ADD CONSTRAINT aufgabe_zustaendig_id_fkey FOREIGN KEY (zustaendig_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: bankverbindung bankverbindung_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.bankverbindung
    ADD CONSTRAINT bankverbindung_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id) ON DELETE CASCADE;


--
-- Name: dokument dokument_geloescht_von_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.dokument
    ADD CONSTRAINT dokument_geloescht_von_fkey FOREIGN KEY (geloescht_von) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: dokument_text dokument_text_dokument_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.dokument_text
    ADD CONSTRAINT dokument_text_dokument_id_fkey FOREIGN KEY (dokument_id) REFERENCES kanzlei.dokument(id) ON DELETE CASCADE;


--
-- Name: forderung forderung_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.forderung
    ADD CONSTRAINT forderung_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: forderung forderung_forderungskonto_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.forderung
    ADD CONSTRAINT forderung_forderungskonto_id_fkey FOREIGN KEY (forderungskonto_id) REFERENCES kanzlei.forderungskonto(id);


--
-- Name: forderung forderung_schuldner_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.forderung
    ADD CONSTRAINT forderung_schuldner_id_fkey FOREIGN KEY (schuldner_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: forderungskonto forderungskonto_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.forderungskonto
    ADD CONSTRAINT forderungskonto_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: frist frist_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.frist
    ADD CONSTRAINT frist_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE RESTRICT;


--
-- Name: frist frist_erledigt_von_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.frist
    ADD CONSTRAINT frist_erledigt_von_fkey FOREIGN KEY (erledigt_von) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: frist frist_erledigung_vorgang_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.frist
    ADD CONSTRAINT frist_erledigung_vorgang_id_fkey FOREIGN KEY (erledigung_vorgang_id) REFERENCES kanzlei.vorgang(id) ON DELETE SET NULL;


--
-- Name: frist frist_hauptfrist_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.frist
    ADD CONSTRAINT frist_hauptfrist_id_fkey FOREIGN KEY (hauptfrist_id) REFERENCES kanzlei.frist(id) ON DELETE CASCADE;


--
-- Name: frist frist_sachbearbeiter_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.frist
    ADD CONSTRAINT frist_sachbearbeiter_id_fkey FOREIGN KEY (sachbearbeiter_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: frist frist_vorgang_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.frist
    ADD CONSTRAINT frist_vorgang_id_fkey FOREIGN KEY (vorgang_id) REFERENCES kanzlei.vorgang(id) ON DELETE SET NULL;


--
-- Name: fristprotokoll fristprotokoll_mitarbeiter_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.fristprotokoll
    ADD CONSTRAINT fristprotokoll_mitarbeiter_id_fkey FOREIGN KEY (mitarbeiter_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: kontakt kontakt_erstellt_von_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontakt
    ADD CONSTRAINT kontakt_erstellt_von_fkey FOREIGN KEY (erstellt_von) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: kontaktbeziehung kontaktbeziehung_organisation_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontaktbeziehung
    ADD CONSTRAINT kontaktbeziehung_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES kanzlei.kontakt(id) ON DELETE CASCADE;


--
-- Name: kontaktbeziehung kontaktbeziehung_person_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontaktbeziehung
    ADD CONSTRAINT kontaktbeziehung_person_id_fkey FOREIGN KEY (person_id) REFERENCES kanzlei.kontakt(id) ON DELETE CASCADE;


--
-- Name: kontaktweg kontaktweg_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.kontaktweg
    ADD CONSTRAINT kontaktweg_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id) ON DELETE CASCADE;


--
-- Name: mahnverfahren mahnverfahren_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mahnverfahren
    ADD CONSTRAINT mahnverfahren_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: mahnverfahren_beteiligter mahnverfahren_beteiligter_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mahnverfahren_beteiligter
    ADD CONSTRAINT mahnverfahren_beteiligter_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: mahnverfahren_beteiligter mahnverfahren_beteiligter_mahnverfahren_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mahnverfahren_beteiligter
    ADD CONSTRAINT mahnverfahren_beteiligter_mahnverfahren_id_fkey FOREIGN KEY (mahnverfahren_id) REFERENCES kanzlei.mahnverfahren(id) ON DELETE CASCADE;


--
-- Name: mitarbeiter mitarbeiter_auth_user_fk; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.mitarbeiter
    ADD CONSTRAINT mitarbeiter_auth_user_fk FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: nachricht_adressat nachricht_adressat_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.nachricht_adressat
    ADD CONSTRAINT nachricht_adressat_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: nachricht_adressat nachricht_adressat_nachricht_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.nachricht_adressat
    ADD CONSTRAINT nachricht_adressat_nachricht_id_fkey FOREIGN KEY (nachricht_id) REFERENCES kanzlei.nachricht(id) ON DELETE CASCADE;


--
-- Name: nachricht nachricht_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.nachricht
    ADD CONSTRAINT nachricht_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id);


--
-- Name: nachricht nachricht_dokument_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.nachricht
    ADD CONSTRAINT nachricht_dokument_id_fkey FOREIGN KEY (dokument_id) REFERENCES kanzlei.dokument(id);


--
-- Name: nachricht nachricht_gesichtet_von_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.nachricht
    ADD CONSTRAINT nachricht_gesichtet_von_fkey FOREIGN KEY (gesichtet_von) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: nachricht nachricht_vorgang_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.nachricht
    ADD CONSTRAINT nachricht_vorgang_id_fkey FOREIGN KEY (vorgang_id) REFERENCES kanzlei.vorgang(id) ON DELETE SET NULL;


--
-- Name: rechnung rechnung_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnung
    ADD CONSTRAINT rechnung_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id);


--
-- Name: rechnung rechnung_dokument_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnung
    ADD CONSTRAINT rechnung_dokument_id_fkey FOREIGN KEY (dokument_id) REFERENCES kanzlei.dokument(id);


--
-- Name: rechnung rechnung_empfaenger_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnung
    ADD CONSTRAINT rechnung_empfaenger_id_fkey FOREIGN KEY (empfaenger_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: rechnung rechnung_ersteller_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnung
    ADD CONSTRAINT rechnung_ersteller_id_fkey FOREIGN KEY (ersteller_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: rechnungsposition rechnungsposition_rechnung_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnungsposition
    ADD CONSTRAINT rechnungsposition_rechnung_id_fkey FOREIGN KEY (rechnung_id) REFERENCES kanzlei.rechnung(id) ON DELETE CASCADE;


--
-- Name: rechnungszahlung rechnungszahlung_buchung_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnungszahlung
    ADD CONSTRAINT rechnungszahlung_buchung_id_fkey FOREIGN KEY (buchung_id) REFERENCES kanzlei.aktenbuchung(id) ON DELETE SET NULL;


--
-- Name: rechnungszahlung rechnungszahlung_rechnung_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.rechnungszahlung
    ADD CONSTRAINT rechnungszahlung_rechnung_id_fkey FOREIGN KEY (rechnung_id) REFERENCES kanzlei.rechnung(id) ON DELETE CASCADE;


--
-- Name: termin termin_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.termin
    ADD CONSTRAINT termin_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE SET NULL;


--
-- Name: termin termin_frist_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.termin
    ADD CONSTRAINT termin_frist_id_fkey FOREIGN KEY (frist_id) REFERENCES kanzlei.frist(id) ON DELETE SET NULL;


--
-- Name: termin termin_wahrnehmender_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.termin
    ADD CONSTRAINT termin_wahrnehmender_id_fkey FOREIGN KEY (wahrnehmender_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: vollstreckungstitel vollstreckungstitel_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vollstreckungstitel
    ADD CONSTRAINT vollstreckungstitel_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: vollstreckungstitel vollstreckungstitel_forderungskonto_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vollstreckungstitel
    ADD CONSTRAINT vollstreckungstitel_forderungskonto_id_fkey FOREIGN KEY (forderungskonto_id) REFERENCES kanzlei.forderungskonto(id) ON DELETE CASCADE;


--
-- Name: vorgang vorgang_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang
    ADD CONSTRAINT vorgang_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: vorgang vorgang_bearbeiter_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang
    ADD CONSTRAINT vorgang_bearbeiter_id_fkey FOREIGN KEY (bearbeiter_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: vorgang_dokument vorgang_dokument_dokument_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang_dokument
    ADD CONSTRAINT vorgang_dokument_dokument_id_fkey FOREIGN KEY (dokument_id) REFERENCES kanzlei.dokument(id);


--
-- Name: vorgang_dokument vorgang_dokument_geloescht_von_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang_dokument
    ADD CONSTRAINT vorgang_dokument_geloescht_von_fkey FOREIGN KEY (geloescht_von) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: vorgang_dokument vorgang_dokument_vorgang_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang_dokument
    ADD CONSTRAINT vorgang_dokument_vorgang_id_fkey FOREIGN KEY (vorgang_id) REFERENCES kanzlei.vorgang(id) ON DELETE CASCADE;


--
-- Name: vorgang vorgang_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang
    ADD CONSTRAINT vorgang_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: vorgang vorgang_ordner_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.vorgang
    ADD CONSTRAINT vorgang_ordner_id_fkey FOREIGN KEY (ordner_id) REFERENCES kanzlei.aktenordner(id);


--
-- Name: zahlungsnachweis zahlungsnachweis_rechnung_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zahlungsnachweis
    ADD CONSTRAINT zahlungsnachweis_rechnung_id_fkey FOREIGN KEY (rechnung_id) REFERENCES kanzlei.rechnung(id) ON DELETE CASCADE;


--
-- Name: zeiterfassung zeiterfassung_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zeiterfassung
    ADD CONSTRAINT zeiterfassung_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: zeiterfassung zeiterfassung_kontakt_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zeiterfassung
    ADD CONSTRAINT zeiterfassung_kontakt_id_fkey FOREIGN KEY (kontakt_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: zeiterfassung zeiterfassung_mitarbeiter_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zeiterfassung
    ADD CONSTRAINT zeiterfassung_mitarbeiter_id_fkey FOREIGN KEY (mitarbeiter_id) REFERENCES kanzlei.mitarbeiter(id);


--
-- Name: zeiterfassung zeiterfassung_rechnung_fk; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zeiterfassung
    ADD CONSTRAINT zeiterfassung_rechnung_fk FOREIGN KEY (rechnung_id) REFERENCES kanzlei.rechnung(id);


--
-- Name: zv_massnahme zv_massnahme_akte_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zv_massnahme
    ADD CONSTRAINT zv_massnahme_akte_id_fkey FOREIGN KEY (akte_id) REFERENCES kanzlei.akte(id) ON DELETE CASCADE;


--
-- Name: zv_massnahme zv_massnahme_schuldner_id_fkey; Type: FK CONSTRAINT; Schema: kanzlei; Owner: -
--

ALTER TABLE ONLY kanzlei.zv_massnahme
    ADD CONSTRAINT zv_massnahme_schuldner_id_fkey FOREIGN KEY (schuldner_id) REFERENCES kanzlei.kontakt(id);


--
-- Name: aenderungsprotokoll; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.aenderungsprotokoll ENABLE ROW LEVEL SECURITY;

--
-- Name: aenderungsprotokoll aenderungsprotokoll_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aenderungsprotokoll_lesen ON kanzlei.aenderungsprotokoll FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: akte; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.akte ENABLE ROW LEVEL SECURITY;

--
-- Name: akte akte_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY akte_aendern ON kanzlei.akte FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: akte akte_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY akte_anlegen ON kanzlei.akte FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: akte_beteiligung; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.akte_beteiligung ENABLE ROW LEVEL SECURITY;

--
-- Name: akte_beteiligung akte_beteiligung_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY akte_beteiligung_aendern ON kanzlei.akte_beteiligung FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: akte_beteiligung akte_beteiligung_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY akte_beteiligung_anlegen ON kanzlei.akte_beteiligung FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: akte_beteiligung akte_beteiligung_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY akte_beteiligung_lesen ON kanzlei.akte_beteiligung FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: akte_beteiligung akte_beteiligung_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY akte_beteiligung_loeschen ON kanzlei.akte_beteiligung FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: akte akte_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY akte_lesen ON kanzlei.akte FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aktenbuchung; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.aktenbuchung ENABLE ROW LEVEL SECURITY;

--
-- Name: aktenbuchung aktenbuchung_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aktenbuchung_aendern ON kanzlei.aktenbuchung FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aktenbuchung aktenbuchung_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aktenbuchung_anlegen ON kanzlei.aktenbuchung FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aktenbuchung aktenbuchung_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aktenbuchung_lesen ON kanzlei.aktenbuchung FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aktenordner; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.aktenordner ENABLE ROW LEVEL SECURITY;

--
-- Name: aktenordner aktenordner_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aktenordner_aendern ON kanzlei.aktenordner FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aktenordner aktenordner_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aktenordner_anlegen ON kanzlei.aktenordner FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aktenordner aktenordner_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aktenordner_lesen ON kanzlei.aktenordner FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: anschrift; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.anschrift ENABLE ROW LEVEL SECURITY;

--
-- Name: anschrift anschrift_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY anschrift_aendern ON kanzlei.anschrift FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: anschrift anschrift_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY anschrift_anlegen ON kanzlei.anschrift FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: anschrift anschrift_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY anschrift_lesen ON kanzlei.anschrift FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: anschrift anschrift_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY anschrift_loeschen ON kanzlei.anschrift FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aufgabe; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.aufgabe ENABLE ROW LEVEL SECURITY;

--
-- Name: aufgabe aufgabe_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aufgabe_aendern ON kanzlei.aufgabe FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aufgabe aufgabe_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aufgabe_anlegen ON kanzlei.aufgabe FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aufgabe aufgabe_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aufgabe_lesen ON kanzlei.aufgabe FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: aufgabe aufgabe_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY aufgabe_loeschen ON kanzlei.aufgabe FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: bankverbindung; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.bankverbindung ENABLE ROW LEVEL SECURITY;

--
-- Name: bankverbindung bankverbindung_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY bankverbindung_aendern ON kanzlei.bankverbindung FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: bankverbindung bankverbindung_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY bankverbindung_anlegen ON kanzlei.bankverbindung FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: bankverbindung bankverbindung_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY bankverbindung_lesen ON kanzlei.bankverbindung FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: bankverbindung bankverbindung_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY bankverbindung_loeschen ON kanzlei.bankverbindung FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: beteiligungsrolle; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.beteiligungsrolle ENABLE ROW LEVEL SECURITY;

--
-- Name: beteiligungsrolle beteiligungsrolle_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY beteiligungsrolle_aendern ON kanzlei.beteiligungsrolle FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: beteiligungsrolle beteiligungsrolle_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY beteiligungsrolle_anlegen ON kanzlei.beteiligungsrolle FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: beteiligungsrolle beteiligungsrolle_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY beteiligungsrolle_lesen ON kanzlei.beteiligungsrolle FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: dokument; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.dokument ENABLE ROW LEVEL SECURITY;

--
-- Name: dokument dokument_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY dokument_aendern ON kanzlei.dokument FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: dokument dokument_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY dokument_anlegen ON kanzlei.dokument FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: dokument dokument_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY dokument_lesen ON kanzlei.dokument FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: dokument dokument_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY dokument_loeschen ON kanzlei.dokument FOR DELETE TO authenticated USING ((( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter) AND (geloescht_am IS NOT NULL)));


--
-- Name: dokument_text; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.dokument_text ENABLE ROW LEVEL SECURITY;

--
-- Name: dokument_text dokument_text_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY dokument_text_lesen ON kanzlei.dokument_text FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: forderung; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.forderung ENABLE ROW LEVEL SECURITY;

--
-- Name: forderung forderung_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY forderung_aendern ON kanzlei.forderung FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: forderung forderung_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY forderung_anlegen ON kanzlei.forderung FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: forderung forderung_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY forderung_lesen ON kanzlei.forderung FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: forderungskonto; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.forderungskonto ENABLE ROW LEVEL SECURITY;

--
-- Name: forderungskonto forderungskonto_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY forderungskonto_aendern ON kanzlei.forderungskonto FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: forderungskonto forderungskonto_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY forderungskonto_anlegen ON kanzlei.forderungskonto FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: forderungskonto forderungskonto_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY forderungskonto_lesen ON kanzlei.forderungskonto FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: frist; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.frist ENABLE ROW LEVEL SECURITY;

--
-- Name: frist frist_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY frist_aendern ON kanzlei.frist FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: frist frist_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY frist_anlegen ON kanzlei.frist FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: frist frist_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY frist_lesen ON kanzlei.frist FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: fristprotokoll; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.fristprotokoll ENABLE ROW LEVEL SECURITY;

--
-- Name: fristprotokoll fristprotokoll_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY fristprotokoll_lesen ON kanzlei.fristprotokoll FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontakt; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.kontakt ENABLE ROW LEVEL SECURITY;

--
-- Name: kontakt kontakt_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontakt_aendern ON kanzlei.kontakt FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontakt kontakt_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontakt_anlegen ON kanzlei.kontakt FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontakt kontakt_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontakt_lesen ON kanzlei.kontakt FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontaktbeziehung; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.kontaktbeziehung ENABLE ROW LEVEL SECURITY;

--
-- Name: kontaktbeziehung kontaktbeziehung_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontaktbeziehung_aendern ON kanzlei.kontaktbeziehung FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontaktbeziehung kontaktbeziehung_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontaktbeziehung_anlegen ON kanzlei.kontaktbeziehung FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontaktbeziehung kontaktbeziehung_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontaktbeziehung_lesen ON kanzlei.kontaktbeziehung FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontaktbeziehung kontaktbeziehung_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontaktbeziehung_loeschen ON kanzlei.kontaktbeziehung FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontaktweg; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.kontaktweg ENABLE ROW LEVEL SECURITY;

--
-- Name: kontaktweg kontaktweg_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontaktweg_aendern ON kanzlei.kontaktweg FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontaktweg kontaktweg_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontaktweg_anlegen ON kanzlei.kontaktweg FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontaktweg kontaktweg_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontaktweg_lesen ON kanzlei.kontaktweg FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: kontaktweg kontaktweg_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY kontaktweg_loeschen ON kanzlei.kontaktweg FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: mahnverfahren; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.mahnverfahren ENABLE ROW LEVEL SECURITY;

--
-- Name: mahnverfahren mahnverfahren_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mahnverfahren_aendern ON kanzlei.mahnverfahren FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: mahnverfahren mahnverfahren_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mahnverfahren_anlegen ON kanzlei.mahnverfahren FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: mahnverfahren_beteiligter; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.mahnverfahren_beteiligter ENABLE ROW LEVEL SECURITY;

--
-- Name: mahnverfahren_beteiligter mahnverfahren_beteiligter_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mahnverfahren_beteiligter_aendern ON kanzlei.mahnverfahren_beteiligter FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: mahnverfahren_beteiligter mahnverfahren_beteiligter_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mahnverfahren_beteiligter_anlegen ON kanzlei.mahnverfahren_beteiligter FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: mahnverfahren_beteiligter mahnverfahren_beteiligter_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mahnverfahren_beteiligter_lesen ON kanzlei.mahnverfahren_beteiligter FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: mahnverfahren mahnverfahren_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mahnverfahren_lesen ON kanzlei.mahnverfahren FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: mitarbeiter; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.mitarbeiter ENABLE ROW LEVEL SECURITY;

--
-- Name: mitarbeiter mitarbeiter_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mitarbeiter_aendern ON kanzlei.mitarbeiter FOR UPDATE TO authenticated USING ((( SELECT kanzlei.ist_admin() AS ist_admin) OR (id = ( SELECT kanzlei.aktueller_mitarbeiter() AS aktueller_mitarbeiter)))) WITH CHECK ((( SELECT kanzlei.ist_admin() AS ist_admin) OR (id = ( SELECT kanzlei.aktueller_mitarbeiter() AS aktueller_mitarbeiter))));


--
-- Name: mitarbeiter mitarbeiter_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mitarbeiter_anlegen ON kanzlei.mitarbeiter FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_admin() AS ist_admin));


--
-- Name: mitarbeiter mitarbeiter_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY mitarbeiter_lesen ON kanzlei.mitarbeiter FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: nachricht; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.nachricht ENABLE ROW LEVEL SECURITY;

--
-- Name: nachricht_adressat; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.nachricht_adressat ENABLE ROW LEVEL SECURITY;

--
-- Name: nachricht_adressat nachricht_adressat_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY nachricht_adressat_aendern ON kanzlei.nachricht_adressat FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: nachricht_adressat nachricht_adressat_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY nachricht_adressat_anlegen ON kanzlei.nachricht_adressat FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: nachricht_adressat nachricht_adressat_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY nachricht_adressat_lesen ON kanzlei.nachricht_adressat FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: nachricht nachricht_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY nachricht_aendern ON kanzlei.nachricht FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: nachricht nachricht_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY nachricht_anlegen ON kanzlei.nachricht FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: nachricht nachricht_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY nachricht_lesen ON kanzlei.nachricht FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnung; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.rechnung ENABLE ROW LEVEL SECURITY;

--
-- Name: rechnung rechnung_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnung_aendern ON kanzlei.rechnung FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnung rechnung_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnung_anlegen ON kanzlei.rechnung FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnung rechnung_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnung_lesen ON kanzlei.rechnung FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnungsposition; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.rechnungsposition ENABLE ROW LEVEL SECURITY;

--
-- Name: rechnungsposition rechnungsposition_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnungsposition_aendern ON kanzlei.rechnungsposition FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnungsposition rechnungsposition_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnungsposition_anlegen ON kanzlei.rechnungsposition FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnungsposition rechnungsposition_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnungsposition_lesen ON kanzlei.rechnungsposition FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnungszahlung; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.rechnungszahlung ENABLE ROW LEVEL SECURITY;

--
-- Name: rechnungszahlung rechnungszahlung_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnungszahlung_aendern ON kanzlei.rechnungszahlung FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnungszahlung rechnungszahlung_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnungszahlung_anlegen ON kanzlei.rechnungszahlung FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnungszahlung rechnungszahlung_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnungszahlung_lesen ON kanzlei.rechnungszahlung FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: rechnungszahlung rechnungszahlung_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY rechnungszahlung_loeschen ON kanzlei.rechnungszahlung FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: referat; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.referat ENABLE ROW LEVEL SECURITY;

--
-- Name: referat referat_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY referat_aendern ON kanzlei.referat FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: referat referat_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY referat_anlegen ON kanzlei.referat FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: referat referat_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY referat_lesen ON kanzlei.referat FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: termin; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.termin ENABLE ROW LEVEL SECURITY;

--
-- Name: termin termin_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY termin_aendern ON kanzlei.termin FOR UPDATE TO authenticated USING ((( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter) AND ((NOT privat) OR (wahrnehmender_id = ( SELECT kanzlei.aktueller_mitarbeiter() AS aktueller_mitarbeiter))))) WITH CHECK ((( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter) AND ((NOT privat) OR (wahrnehmender_id = ( SELECT kanzlei.aktueller_mitarbeiter() AS aktueller_mitarbeiter)))));


--
-- Name: termin termin_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY termin_anlegen ON kanzlei.termin FOR INSERT TO authenticated WITH CHECK ((( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter) AND ((NOT privat) OR (wahrnehmender_id = ( SELECT kanzlei.aktueller_mitarbeiter() AS aktueller_mitarbeiter)))));


--
-- Name: termin termin_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY termin_lesen ON kanzlei.termin FOR SELECT TO authenticated USING ((( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter) AND ((NOT privat) OR (wahrnehmender_id = ( SELECT kanzlei.aktueller_mitarbeiter() AS aktueller_mitarbeiter)))));


--
-- Name: termin termin_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY termin_loeschen ON kanzlei.termin FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vollstreckungstitel; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.vollstreckungstitel ENABLE ROW LEVEL SECURITY;

--
-- Name: vollstreckungstitel vollstreckungstitel_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vollstreckungstitel_aendern ON kanzlei.vollstreckungstitel FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vollstreckungstitel vollstreckungstitel_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vollstreckungstitel_anlegen ON kanzlei.vollstreckungstitel FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vollstreckungstitel vollstreckungstitel_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vollstreckungstitel_lesen ON kanzlei.vollstreckungstitel FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vorgang; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.vorgang ENABLE ROW LEVEL SECURITY;

--
-- Name: vorgang vorgang_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vorgang_aendern ON kanzlei.vorgang FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vorgang vorgang_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vorgang_anlegen ON kanzlei.vorgang FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vorgang_dokument; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.vorgang_dokument ENABLE ROW LEVEL SECURITY;

--
-- Name: vorgang_dokument vorgang_dokument_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vorgang_dokument_aendern ON kanzlei.vorgang_dokument FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vorgang_dokument vorgang_dokument_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vorgang_dokument_anlegen ON kanzlei.vorgang_dokument FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vorgang_dokument vorgang_dokument_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vorgang_dokument_lesen ON kanzlei.vorgang_dokument FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vorgang vorgang_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vorgang_lesen ON kanzlei.vorgang FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: vorgang vorgang_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY vorgang_loeschen ON kanzlei.vorgang FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zahlungsnachweis; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.zahlungsnachweis ENABLE ROW LEVEL SECURITY;

--
-- Name: zahlungsnachweis zahlungsnachweis_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zahlungsnachweis_aendern ON kanzlei.zahlungsnachweis FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zahlungsnachweis zahlungsnachweis_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zahlungsnachweis_anlegen ON kanzlei.zahlungsnachweis FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zahlungsnachweis zahlungsnachweis_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zahlungsnachweis_lesen ON kanzlei.zahlungsnachweis FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zahlungsnachweis zahlungsnachweis_loeschen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zahlungsnachweis_loeschen ON kanzlei.zahlungsnachweis FOR DELETE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zeiterfassung; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.zeiterfassung ENABLE ROW LEVEL SECURITY;

--
-- Name: zeiterfassung zeiterfassung_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zeiterfassung_aendern ON kanzlei.zeiterfassung FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zeiterfassung zeiterfassung_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zeiterfassung_anlegen ON kanzlei.zeiterfassung FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zeiterfassung zeiterfassung_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zeiterfassung_lesen ON kanzlei.zeiterfassung FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zv_massnahme; Type: ROW SECURITY; Schema: kanzlei; Owner: -
--

ALTER TABLE kanzlei.zv_massnahme ENABLE ROW LEVEL SECURITY;

--
-- Name: zv_massnahme zv_massnahme_aendern; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zv_massnahme_aendern ON kanzlei.zv_massnahme FOR UPDATE TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter)) WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zv_massnahme zv_massnahme_anlegen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zv_massnahme_anlegen ON kanzlei.zv_massnahme FOR INSERT TO authenticated WITH CHECK (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: zv_massnahme zv_massnahme_lesen; Type: POLICY; Schema: kanzlei; Owner: -
--

CREATE POLICY zv_massnahme_lesen ON kanzlei.zv_massnahme FOR SELECT TO authenticated USING (( SELECT kanzlei.ist_mitarbeiter() AS ist_mitarbeiter));


--
-- Name: SCHEMA kanzlei; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA kanzlei TO authenticated;
GRANT USAGE ON SCHEMA kanzlei TO service_role;


--
-- Name: FUNCTION abgelegte_nachrichten_sichten(); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.abgelegte_nachrichten_sichten() FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.abgelegte_nachrichten_sichten() TO authenticated;
GRANT ALL ON FUNCTION kanzlei.abgelegte_nachrichten_sichten() TO service_role;


--
-- Name: FUNCTION ablage_pruefen(p_akte uuid); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.ablage_pruefen(p_akte uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.ablage_pruefen(p_akte uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.ablage_pruefen(p_akte uuid) TO service_role;


--
-- Name: FUNCTION ablagepfad(p_akte uuid, p_ordner uuid, p_dateiname text); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.ablagepfad(p_akte uuid, p_ordner uuid, p_dateiname text) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.ablagepfad(p_akte uuid, p_ordner uuid, p_dateiname text) TO service_role;


--
-- Name: FUNCTION akte_ablegen(p_akte uuid, p_grund text, p_archivbox text, p_standort text, p_aufbewahrung date, p_datum date); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.akte_ablegen(p_akte uuid, p_grund text, p_archivbox text, p_standort text, p_aufbewahrung date, p_datum date) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.akte_ablegen(p_akte uuid, p_grund text, p_archivbox text, p_standort text, p_aufbewahrung date, p_datum date) TO service_role;


--
-- Name: FUNCTION akte_entfernen(p_akte uuid); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.akte_entfernen(p_akte uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.akte_entfernen(p_akte uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.akte_entfernen(p_akte uuid) TO service_role;


--
-- Name: FUNCTION akte_umfang(p_akte uuid); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.akte_umfang(p_akte uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.akte_umfang(p_akte uuid) TO service_role;


--
-- Name: FUNCTION akte_zurueckholen(p_akte uuid); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.akte_zurueckholen(p_akte uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.akte_zurueckholen(p_akte uuid) TO service_role;


--
-- Name: FUNCTION aktenvorschlag(p_nachricht uuid); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.aktenvorschlag(p_nachricht uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.aktenvorschlag(p_nachricht uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.aktenvorschlag(p_nachricht uuid) TO service_role;


--
-- Name: FUNCTION aktueller_mitarbeiter(); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.aktueller_mitarbeiter() FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.aktueller_mitarbeiter() TO authenticated;
GRANT ALL ON FUNCTION kanzlei.aktueller_mitarbeiter() TO service_role;


--
-- Name: TABLE kontakt; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.kontakt TO authenticated;
GRANT ALL ON TABLE kanzlei.kontakt TO service_role;


--
-- Name: FUNCTION anzeigename(k kanzlei.kontakt); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.anzeigename(k kanzlei.kontakt) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.anzeigename(k kanzlei.kontakt) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.anzeigename(k kanzlei.kontakt) TO service_role;


--
-- Name: FUNCTION aufbewahrung_bis(p_ende date); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.aufbewahrung_bis(p_ende date) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.aufbewahrung_bis(p_ende date) TO service_role;


--
-- Name: FUNCTION dateityp(p_name text); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.dateityp(p_name text) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.dateityp(p_name text) TO service_role;


--
-- Name: FUNCTION fristen_anlegen(p_akte uuid, p_fristen jsonb); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.fristen_anlegen(p_akte uuid, p_fristen jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.fristen_anlegen(p_akte uuid, p_fristen jsonb) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.fristen_anlegen(p_akte uuid, p_fristen jsonb) TO service_role;


--
-- Name: FUNCTION ist_admin(); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.ist_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.ist_admin() TO authenticated;
GRANT ALL ON FUNCTION kanzlei.ist_admin() TO service_role;


--
-- Name: FUNCTION ist_mitarbeiter(); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.ist_mitarbeiter() FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.ist_mitarbeiter() TO authenticated;
GRANT ALL ON FUNCTION kanzlei.ist_mitarbeiter() TO service_role;


--
-- Name: FUNCTION kollision(p_kontakt uuid); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.kollision(p_kontakt uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.kollision(p_kontakt uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.kollision(p_kontakt uuid) TO service_role;


--
-- Name: FUNCTION kontakt_akten(p_kontakt uuid); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.kontakt_akten(p_kontakt uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.kontakt_akten(p_kontakt uuid) TO service_role;


--
-- Name: FUNCTION konto_verbinden(p_email text, p_kuerzel text); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.konto_verbinden(p_email text, p_kuerzel text) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.konto_verbinden(p_email text, p_kuerzel text) TO service_role;


--
-- Name: FUNCTION mandat_anlegen(p jsonb); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.mandat_anlegen(p jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.mandat_anlegen(p jsonb) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.mandat_anlegen(p jsonb) TO service_role;


--
-- Name: FUNCTION nachricht_zuordnen(p_nachricht uuid, p_akte uuid); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.nachricht_zuordnen(p_nachricht uuid, p_akte uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.nachricht_zuordnen(p_nachricht uuid, p_akte uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.nachricht_zuordnen(p_nachricht uuid, p_akte uuid) TO service_role;


--
-- Name: FUNCTION nachricht_zurueck(p_nachricht uuid, p_akte_vorher uuid); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.nachricht_zurueck(p_nachricht uuid, p_akte_vorher uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.nachricht_zurueck(p_nachricht uuid, p_akte_vorher uuid) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.nachricht_zurueck(p_nachricht uuid, p_akte_vorher uuid) TO service_role;


--
-- Name: FUNCTION naechste_ablagenummer(); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.naechste_ablagenummer() TO authenticated;
GRANT ALL ON FUNCTION kanzlei.naechste_ablagenummer() TO service_role;


--
-- Name: FUNCTION naechste_aktennummer(p_jahr integer); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.naechste_aktennummer(p_jahr integer) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.naechste_aktennummer(p_jahr integer) TO service_role;


--
-- Name: FUNCTION naechstes_aktenzeichen(); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.naechstes_aktenzeichen() TO authenticated;
GRANT ALL ON FUNCTION kanzlei.naechstes_aktenzeichen() TO service_role;


--
-- Name: FUNCTION papierkorbpfad(p_art text, p_id uuid, p_dateiname text); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.papierkorbpfad(p_art text, p_id uuid, p_dateiname text) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.papierkorbpfad(p_art text, p_id uuid, p_dateiname text) TO service_role;


--
-- Name: FUNCTION pfadtauglich(p_text text); Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON FUNCTION kanzlei.pfadtauglich(p_text text) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.pfadtauglich(p_text text) TO service_role;


--
-- Name: FUNCTION volltextsuche(p_frage text, p_akte uuid, p_grenze integer); Type: ACL; Schema: kanzlei; Owner: -
--

REVOKE ALL ON FUNCTION kanzlei.volltextsuche(p_frage text, p_akte uuid, p_grenze integer) FROM PUBLIC;
GRANT ALL ON FUNCTION kanzlei.volltextsuche(p_frage text, p_akte uuid, p_grenze integer) TO authenticated;
GRANT ALL ON FUNCTION kanzlei.volltextsuche(p_frage text, p_akte uuid, p_grenze integer) TO service_role;


--
-- Name: TABLE dokument; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.dokument TO authenticated;
GRANT ALL ON TABLE kanzlei.dokument TO service_role;


--
-- Name: TABLE vorgang; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.vorgang TO authenticated;
GRANT ALL ON TABLE kanzlei.vorgang TO service_role;


--
-- Name: TABLE vorgang_dokument; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.vorgang_dokument TO authenticated;
GRANT ALL ON TABLE kanzlei.vorgang_dokument TO service_role;


--
-- Name: TABLE ablageplan; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.ablageplan TO authenticated;
GRANT ALL ON TABLE kanzlei.ablageplan TO service_role;


--
-- Name: TABLE aenderungsprotokoll; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT ON TABLE kanzlei.aenderungsprotokoll TO authenticated;
GRANT ALL ON TABLE kanzlei.aenderungsprotokoll TO service_role;


--
-- Name: SEQUENCE aenderungsprotokoll_id_seq; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE kanzlei.aenderungsprotokoll_id_seq TO authenticated;
GRANT ALL ON SEQUENCE kanzlei.aenderungsprotokoll_id_seq TO service_role;


--
-- Name: TABLE akte; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.akte TO authenticated;
GRANT ALL ON TABLE kanzlei.akte TO service_role;


--
-- Name: TABLE aufgabe; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.aufgabe TO authenticated;
GRANT ALL ON TABLE kanzlei.aufgabe TO service_role;


--
-- Name: TABLE frist; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.frist TO authenticated;
GRANT ALL ON TABLE kanzlei.frist TO service_role;


--
-- Name: TABLE mitarbeiter; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.mitarbeiter TO authenticated;
GRANT ALL ON TABLE kanzlei.mitarbeiter TO service_role;


--
-- Name: TABLE rechnung; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.rechnung TO authenticated;
GRANT ALL ON TABLE kanzlei.rechnung TO service_role;


--
-- Name: TABLE rechnungszahlung; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.rechnungszahlung TO authenticated;
GRANT ALL ON TABLE kanzlei.rechnungszahlung TO service_role;


--
-- Name: TABLE zahlungsnachweis; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.zahlungsnachweis TO authenticated;
GRANT ALL ON TABLE kanzlei.zahlungsnachweis TO service_role;


--
-- Name: TABLE rechnung_stand; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.rechnung_stand TO authenticated;
GRANT ALL ON TABLE kanzlei.rechnung_stand TO service_role;


--
-- Name: TABLE referat; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.referat TO authenticated;
GRANT ALL ON TABLE kanzlei.referat TO service_role;


--
-- Name: TABLE akte_arbeitsstand; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.akte_arbeitsstand TO authenticated;
GRANT ALL ON TABLE kanzlei.akte_arbeitsstand TO service_role;


--
-- Name: TABLE akte_beteiligung; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.akte_beteiligung TO authenticated;
GRANT ALL ON TABLE kanzlei.akte_beteiligung TO service_role;


--
-- Name: TABLE aktenordner; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.aktenordner TO authenticated;
GRANT ALL ON TABLE kanzlei.aktenordner TO service_role;


--
-- Name: TABLE beteiligungsrolle; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.beteiligungsrolle TO authenticated;
GRANT ALL ON TABLE kanzlei.beteiligungsrolle TO service_role;


--
-- Name: TABLE akte_dokument; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON TABLE kanzlei.akte_dokument TO service_role;
GRANT SELECT ON TABLE kanzlei.akte_dokument TO authenticated;


--
-- Name: TABLE aktenbuchung; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.aktenbuchung TO authenticated;
GRANT ALL ON TABLE kanzlei.aktenbuchung TO service_role;


--
-- Name: TABLE akte_konto; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.akte_konto TO authenticated;
GRANT ALL ON TABLE kanzlei.akte_konto TO service_role;


--
-- Name: TABLE termin; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.termin TO authenticated;
GRANT ALL ON TABLE kanzlei.termin TO service_role;


--
-- Name: TABLE akte_uebersicht; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON TABLE kanzlei.akte_uebersicht TO service_role;
GRANT SELECT ON TABLE kanzlei.akte_uebersicht TO authenticated;


--
-- Name: TABLE aktenordner_stand; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.aktenordner_stand TO authenticated;
GRANT ALL ON TABLE kanzlei.aktenordner_stand TO service_role;


--
-- Name: TABLE anschrift; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.anschrift TO authenticated;
GRANT ALL ON TABLE kanzlei.anschrift TO service_role;


--
-- Name: TABLE bankverbindung; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.bankverbindung TO authenticated;
GRANT ALL ON TABLE kanzlei.bankverbindung TO service_role;


--
-- Name: TABLE dokument_akte; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.dokument_akte TO authenticated;
GRANT ALL ON TABLE kanzlei.dokument_akte TO service_role;


--
-- Name: TABLE dokument_ohne_akte; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.dokument_ohne_akte TO authenticated;
GRANT ALL ON TABLE kanzlei.dokument_ohne_akte TO service_role;


--
-- Name: TABLE dokument_text; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON TABLE kanzlei.dokument_text TO service_role;
GRANT SELECT ON TABLE kanzlei.dokument_text TO authenticated;


--
-- Name: TABLE forderung; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.forderung TO authenticated;
GRANT ALL ON TABLE kanzlei.forderung TO service_role;


--
-- Name: TABLE forderungskonto; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.forderungskonto TO authenticated;
GRANT ALL ON TABLE kanzlei.forderungskonto TO service_role;


--
-- Name: TABLE fremdgeldsaldo; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.fremdgeldsaldo TO authenticated;
GRANT ALL ON TABLE kanzlei.fremdgeldsaldo TO service_role;


--
-- Name: TABLE fristprotokoll; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT ON TABLE kanzlei.fristprotokoll TO authenticated;
GRANT ALL ON TABLE kanzlei.fristprotokoll TO service_role;


--
-- Name: TABLE fristenkontrolle; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.fristenkontrolle TO authenticated;
GRANT ALL ON TABLE kanzlei.fristenkontrolle TO service_role;


--
-- Name: SEQUENCE fristprotokoll_id_seq; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON SEQUENCE kanzlei.fristprotokoll_id_seq TO service_role;


--
-- Name: TABLE kontaktbeziehung; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.kontaktbeziehung TO authenticated;
GRANT ALL ON TABLE kanzlei.kontaktbeziehung TO service_role;


--
-- Name: TABLE kontaktbeziehung_sicht; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.kontaktbeziehung_sicht TO authenticated;
GRANT ALL ON TABLE kanzlei.kontaktbeziehung_sicht TO service_role;


--
-- Name: TABLE kontaktweg; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE kanzlei.kontaktweg TO authenticated;
GRANT ALL ON TABLE kanzlei.kontaktweg TO service_role;


--
-- Name: TABLE mahnverfahren; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.mahnverfahren TO authenticated;
GRANT ALL ON TABLE kanzlei.mahnverfahren TO service_role;


--
-- Name: TABLE mahnverfahren_beteiligter; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.mahnverfahren_beteiligter TO authenticated;
GRANT ALL ON TABLE kanzlei.mahnverfahren_beteiligter TO service_role;


--
-- Name: TABLE nachricht; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.nachricht TO authenticated;
GRANT ALL ON TABLE kanzlei.nachricht TO service_role;


--
-- Name: TABLE nachricht_adressat; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.nachricht_adressat TO authenticated;
GRANT ALL ON TABLE kanzlei.nachricht_adressat TO service_role;


--
-- Name: TABLE papierkorb; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.papierkorb TO authenticated;
GRANT ALL ON TABLE kanzlei.papierkorb TO service_role;


--
-- Name: TABLE rechnungsposition; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.rechnungsposition TO authenticated;
GRANT ALL ON TABLE kanzlei.rechnungsposition TO service_role;


--
-- Name: TABLE text_offen; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON TABLE kanzlei.text_offen TO service_role;


--
-- Name: TABLE verwaister_platzhalter; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT ALL ON TABLE kanzlei.verwaister_platzhalter TO service_role;


--
-- Name: TABLE vollstreckungstitel; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.vollstreckungstitel TO authenticated;
GRANT ALL ON TABLE kanzlei.vollstreckungstitel TO service_role;


--
-- Name: TABLE zeiterfassung; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.zeiterfassung TO authenticated;
GRANT ALL ON TABLE kanzlei.zeiterfassung TO service_role;


--
-- Name: TABLE zv_massnahme; Type: ACL; Schema: kanzlei; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE kanzlei.zv_massnahme TO authenticated;
GRANT ALL ON TABLE kanzlei.zv_massnahme TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: kanzlei; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA kanzlei GRANT SELECT,USAGE ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA kanzlei GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: kanzlei; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA kanzlei GRANT SELECT,INSERT,UPDATE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA kanzlei GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--


