-- Personalização opcional do fundo da página, independente da cor do topo.
ALTER TABLE special_pages ADD COLUMN page_background_color TEXT;
ALTER TABLE special_pages ADD COLUMN page_background_image_url TEXT;
ALTER TABLE special_pages ADD COLUMN page_background_repeat TEXT;
ALTER TABLE special_pages ADD COLUMN page_background_position_x TEXT;
ALTER TABLE special_pages ADD COLUMN page_background_position_y TEXT;
