-- Privater Speicher für die Akten. Lesen und schreiben dürfen nur aktive Mitarbeiter,
-- endgültig löschen nur aus dem Papierkorb heraus.
INSERT INTO storage.buckets (id, name, public) VALUES ('akten', 'akten', false);

CREATE POLICY akten_ablegen ON storage.objects FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'akten'::text) AND kanzlei.ist_mitarbeiter()));

CREATE POLICY akten_ersetzen ON storage.objects FOR UPDATE TO authenticated USING (((bucket_id = 'akten'::text) AND kanzlei.ist_mitarbeiter())) WITH CHECK (((bucket_id = 'akten'::text) AND kanzlei.ist_mitarbeiter()));

CREATE POLICY akten_lesen ON storage.objects FOR SELECT TO authenticated USING (((bucket_id = 'akten'::text) AND kanzlei.ist_mitarbeiter()));

