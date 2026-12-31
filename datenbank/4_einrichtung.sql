-- Erster Aufruf im Browser: legt das Konto der ersten Person an, danach nie wieder eines.
-- Liegt in public, weil Unangemeldete auf das Schema kanzlei keinen Zugriff haben.
CREATE FUNCTION public.einrichtung_offen() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
    AS $$ SELECT NOT EXISTS (SELECT 1 FROM kanzlei.mitarbeiter) $$;

CREATE FUNCTION public.einrichten(name text, kuerzel text, email text, passwort text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
    AS $$
DECLARE
  konto uuid := gen_random_uuid();
  mail text := lower(trim(einrichten.email));
BEGIN
  -- Die Sperre verhindert, dass zwei gleichzeitige Aufrufe beide durchkommen.
  LOCK TABLE kanzlei.mitarbeiter IN EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM kanzlei.mitarbeiter) THEN
    RAISE EXCEPTION 'Die Einrichtung ist bereits abgeschlossen.';
  END IF;
  IF coalesce(trim(einrichten.name), '') = '' OR coalesce(trim(einrichten.kuerzel), '') = '' THEN
    RAISE EXCEPTION 'Name und Kürzel fehlen.';
  END IF;
  IF coalesce(mail, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Die E-Mail-Adresse ist ungültig.';
  END IF;
  -- bcrypt wertet nur 72 Byte aus.
  IF length(coalesce(einrichten.passwort, '')) < 12 OR octet_length(einrichten.passwort) > 72 THEN
    RAISE EXCEPTION 'Das Passwort braucht 12 bis 72 Zeichen.';
  END IF;

  -- Die leeren Marken sind nötig: Mit NULL scheitert die Anmeldung.
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  VALUES ('00000000-0000-0000-0000-000000000000', konto, 'authenticated', 'authenticated', mail,
          extensions.crypt(einrichten.passwort, extensions.gen_salt('bf', 10)), now(),
          '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
  VALUES (konto::text, konto, jsonb_build_object('sub', konto::text, 'email', mail, 'email_verified', true), 'email', now(), now());
  INSERT INTO kanzlei.mitarbeiter (kuerzel, name, rolle, email, auth_user_id)
  VALUES (trim(einrichten.kuerzel), trim(einrichten.name), 'admin', mail, konto);
END $$;

REVOKE ALL ON FUNCTION public.einrichtung_offen(), public.einrichten(text, text, text, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.einrichtung_offen(), public.einrichten(text, text, text, text) TO anon;
