INSERT INTO kanzlei.beteiligungsrolle (bezeichnung, gegenseite) VALUES
    ('Mandant', false),
    ('Gegner', true),
    ('Gegenanwalt', true),
    ('Gericht 1. Instanz', false),
    ('Gericht 2. Instanz', false),
    ('Behörde', false),
    ('Staatsanwaltschaft', false),
    ('Polizeidienststelle', false),
    ('Rechtsschutzversicherung', false),
    ('Haftpflichtversicherung', false),
    ('Sachverständiger', false),
    ('Notar', false),
    ('Zeuge', false),
    ('Sonstiger', false);

INSERT INTO kanzlei.referat (kuerzel, bezeichnung) VALUES
    ('Arbe', 'Arbeitsrecht'),
    ('Erbr', 'Erbrecht'),
    ('Fami', 'Familienrecht'),
    ('Miet', 'Mietrecht'),
    ('Sozi', 'Sozialrecht'),
    ('Stra', 'Strafrecht'),
    ('Verk', 'Verkehrsrecht'),
    ('Vert', 'Vertragsrecht'),
    ('Verw', 'Verwaltungsrecht');
