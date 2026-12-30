-- Personalização opcional do cabeçalho; valores nulos mantêm o desenho atual.
ALTER TABLE special_pages ADD COLUMN hero_content_background_color TEXT;
ALTER TABLE special_pages ADD COLUMN hero_content_background_image_url TEXT;
ALTER TABLE special_pages ADD COLUMN hero_content_background_style TEXT;
ALTER TABLE special_pages ADD COLUMN hero_image_placement TEXT;
