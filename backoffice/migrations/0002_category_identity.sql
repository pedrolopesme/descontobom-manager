-- Identidade visual de cada categoria no site (cor principal, emoji, frase, ícone e capa).
-- Tudo opcional: sem valor, o site usa o visual padrão. ícone e capa guardam o caminho público (/midia/categorias/<arquivo>).
ALTER TABLE categories ADD COLUMN color TEXT;
ALTER TABLE categories ADD COLUMN emoji TEXT;
ALTER TABLE categories ADD COLUMN tagline TEXT;
ALTER TABLE categories ADD COLUMN icon_url TEXT;
ALTER TABLE categories ADD COLUMN cover_url TEXT;

-- Valores iniciais das 15 categorias atuais (os mesmos do desenho). Só preenche o que ainda está vazio.
UPDATE categories SET color='#EA580C',emoji='🛒',tagline='Mercado e bebidas com preço de atacado' WHERE slug='alimentos-e-bebidas' AND color IS NULL;
UPDATE categories SET color='#DC2626',emoji='🚗',tagline='Tudo para o seu carro, gastando menos' WHERE slug='automotivo' AND color IS NULL;
UPDATE categories SET color='#DB2777',emoji='💄',tagline='Skincare, maquiagem e perfumes em oferta' WHERE slug='beleza-e-cuidados-pessoais' AND color IS NULL;
UPDATE categories SET color='#0D9488',emoji='🏠',tagline='Deixe a casa com a sua cara por menos' WHERE slug='casa-e-decoracao' AND color IS NULL;
UPDATE categories SET color='#0284C7',emoji='🧺',tagline='Linha branca e portáteis com desconto' WHERE slug='eletrodomesticos' AND color IS NULL;
UPDATE categories SET color='#4F46E5',emoji='📱',tagline='Celulares, TVs e áudio no menor preço' WHERE slug='eletronicos' AND color IS NULL;
UPDATE categories SET color='#16A34A',emoji='⚽',tagline='Equipamento para treinar e se divertir' WHERE slug='esporte-e-lazer' AND color IS NULL;
UPDATE categories SET color='#B45309',emoji='🔧',tagline='Ferramentas e material para a sua obra' WHERE slug='ferramentas-e-construcao' AND color IS NULL;
UPDATE categories SET color='#F59E0B',emoji='🧸',tagline='Brinquedos e enxoval que cabem no bolso' WHERE slug='infantil-e-brinquedos' AND color IS NULL;
UPDATE categories SET color='#7C3AED',emoji='🎮',tagline='Notebooks, periféricos e games' WHERE slug='informatica-e-games' AND color IS NULL;
UPDATE categories SET color='#0891B2',emoji='📚',tagline='Leitura, filmes e música com desconto' WHERE slug='livros-filmes-e-musica' AND color IS NULL;
UPDATE categories SET color='#C026D3',emoji='👟',tagline='Roupas, tênis e acessórios em promoção' WHERE slug='moda-e-acessorios' AND color IS NULL;
UPDATE categories SET color='#2563EB',emoji='✏️',tagline='Material escolar e de escritório' WHERE slug='papelaria-e-escritorio' AND color IS NULL;
UPDATE categories SET color='#A16207',emoji='🐾',tagline='Ração, petiscos e cuidados para o seu pet' WHERE slug='pet-shop' AND color IS NULL;
UPDATE categories SET color='#059669',emoji='💊',tagline='Suplementos e cuidados com a saúde' WHERE slug='saude-e-bem-estar' AND color IS NULL;
