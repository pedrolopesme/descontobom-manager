-- Vitrine das tags no site (/tags e /tags/<slug>). As tags são muitas e pulverizadas: só as marcadas como principais
-- aparecem em /tags (em temas e em A–Z); as demais continuam com página própria e acessíveis pela busca de tags.
-- Tudo opcional: sem valor, o site usa o nome da tag e textos padrão.
CREATE TABLE IF NOT EXISTS tag_themes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  emoji TEXT,
  color TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE tags ADD COLUMN display_name TEXT;   -- título nas páginas (ex.: "50% OFF" para "50 Porcento OFF")
ALTER TABLE tags ADD COLUMN principal INTEGER NOT NULL DEFAULT 0;  -- 1 = aparece em /tags
ALTER TABLE tags ADD COLUMN theme_id INTEGER;     -- tag_themes.id
ALTER TABLE tags ADD COLUMN featured_rank INTEGER; -- 1 a 6, "Tags em alta"
ALTER TABLE tags ADD COLUMN color TEXT;
ALTER TABLE tags ADD COLUMN emoji TEXT;
ALTER TABLE tags ADD COLUMN tagline TEXT;         -- subtítulo da página da tag (até 120)
ALTER TABLE tags ADD COLUMN about TEXT;           -- bloco "Sobre a tag" (até 1.500)
ALTER TABLE tags ADD COLUMN related TEXT;         -- slugs de tags relacionadas, separados por vírgula (até 6)
CREATE INDEX IF NOT EXISTS idx_tags_principal ON tags(principal, theme_id);

-- Temas (os do desenho de /tags, mais Infantil, que tem volume próprio).
INSERT OR IGNORE INTO tag_themes(name,slug,emoji,color,position) VALUES
  ('Descontos e frete','descontos-e-frete','🏷️','#7732E3',1),
  ('Casa e cozinha','casa-e-cozinha','🏠','#D97706',2),
  ('Tecnologia','tecnologia','📱','#2563EB',3),
  ('Beleza e cuidado','beleza-e-cuidado','💄','#DB2777',4),
  ('Moda','moda','👟','#0F766E',5),
  ('Esporte e saúde','esporte-e-saude','🏃','#059669',6),
  ('Infantil','infantil','🧸','#F59E0B',7);

-- Tags principais, escolhidas entre as com mais produtos (contagem de 21/12/2026), deixando de fora adjetivos
-- genéricos ("Conforto", "Estilo", "Portátil") e duplicadas ("Casa e Decoração", "Acessórios").
UPDATE tags SET principal=1, theme_id=(SELECT id FROM tag_themes WHERE slug='descontos-e-frete') WHERE slug IN ('frete-gratis','50-porcento-off','amazon-prime','achadinhos','cupom') AND deleted_at IS NULL;
UPDATE tags SET principal=1, theme_id=(SELECT id FROM tag_themes WHERE slug='casa-e-cozinha') WHERE slug IN ('decoracao','casa','cozinha','eletrodomestico','limpeza','organizacao','fritadeira','cafe','geladeira','ar-condicionado') AND deleted_at IS NULL;
UPDATE tags SET principal=1, theme_id=(SELECT id FROM tag_themes WHERE slug='tecnologia') WHERE slug IN ('eletronicos','smartphone','smart-tv','notebook','fone-de-ouvido','bluetooth','gamer','camera','monitor','caixa-de-som') AND deleted_at IS NULL;
UPDATE tags SET principal=1, theme_id=(SELECT id FROM tag_themes WHERE slug='beleza-e-cuidado') WHERE slug IN ('beleza','cuidados-pessoais','perfume','cabelo','hidratante','maquiagem','shampoo','desodorante') AND deleted_at IS NULL;
UPDATE tags SET principal=1, theme_id=(SELECT id FROM tag_themes WHERE slug='moda') WHERE slug IN ('moda','tenis','moda-masculina','moda-feminina','camiseta','mochila','relogio') AND deleted_at IS NULL;
UPDATE tags SET principal=1, theme_id=(SELECT id FROM tag_themes WHERE slug='esporte-e-saude') WHERE slug IN ('esporte','saude','corrida','suplemento','fitness','academia','whey-protein','creatina') AND deleted_at IS NULL;
UPDATE tags SET principal=1, theme_id=(SELECT id FROM tag_themes WHERE slug='infantil') WHERE slug IN ('infantil','brinquedo','bebe') AND deleted_at IS NULL;

-- Nome de exibição e emoji das principais (só onde o nome original não serve como título).
UPDATE tags SET display_name='50% OFF' WHERE slug='50-porcento-off' AND display_name IS NULL;
UPDATE tags SET display_name='Air Fryer e fritadeiras' WHERE slug='fritadeira' AND display_name IS NULL;
UPDATE tags SET display_name='Eletrodomésticos' WHERE slug='eletrodomestico' AND display_name IS NULL;
UPDATE tags SET display_name='Fones de ouvido' WHERE slug='fone-de-ouvido' AND display_name IS NULL;
UPDATE tags SET display_name='Câmeras' WHERE slug='camera' AND display_name IS NULL;
UPDATE tags SET display_name='Caixas de som' WHERE slug='caixa-de-som' AND display_name IS NULL;
UPDATE tags SET display_name='Brinquedos' WHERE slug='brinquedo' AND display_name IS NULL;
UPDATE tags SET display_name='Suplementos' WHERE slug='suplemento' AND display_name IS NULL;
UPDATE tags SET display_name='Perfumes' WHERE slug='perfume' AND display_name IS NULL;
UPDATE tags SET display_name='Relógios' WHERE slug='relogio' AND display_name IS NULL;
UPDATE tags SET display_name='Mochilas' WHERE slug='mochila' AND display_name IS NULL;
UPDATE tags SET display_name='Camisetas' WHERE slug='camiseta' AND display_name IS NULL;
UPDATE tags SET display_name='Monitores' WHERE slug='monitor' AND display_name IS NULL;

-- "Tags em alta" (as do desenho) com cor, emoji, subtítulo, texto "Sobre" e relacionadas.
UPDATE tags SET featured_rank=1, color='#059669', emoji='🚚',
  tagline='Ofertas que chegam sem custo de entrega, checadas todo dia.',
  about='Aqui entram só ofertas em que a loja informa frete grátis para a maior parte do Brasil, seja para todos os clientes ou para assinantes (como Amazon Prime e Meli+). Antes de fechar a compra, confira o CEP no site da loja: a condição pode variar por região e por valor mínimo do pedido.',
  related='amazon-prime,achadinhos,50-porcento-off,cupom'
  WHERE slug='frete-gratis' AND featured_rank IS NULL;
UPDATE tags SET featured_rank=2, color='#7732E3', emoji='✂️',
  tagline='Produtos pela metade do preço (ou menos), checados todo dia.',
  about='Aqui entram só ofertas com pelo menos 50% de desconto sobre o preço anterior informado pela loja. O nosso time confere o preço antes de publicar e tira a oferta do ar quando ela acaba ou o desconto cai.',
  related='achadinhos,frete-gratis,cupom,amazon-prime'
  WHERE slug='50-porcento-off' AND featured_rank IS NULL;
UPDATE tags SET featured_rank=3, color='#2563EB', emoji='👑',
  tagline='Ofertas com entrega rápida e frete grátis para assinantes Prime.',
  about='Ofertas da Amazon com o selo Prime: para quem assina, a entrega costuma ser mais rápida e sem frete. Quem não assina também pode comprar, mas paga o frete normal. Vale somar quanto você gasta de frete por mês antes de decidir pela assinatura.',
  related='frete-gratis,achadinhos,50-porcento-off,smart-tv'
  WHERE slug='amazon-prime' AND featured_rank IS NULL;
UPDATE tags SET featured_rank=4, color='#FE1063', emoji='🔥',
  tagline='Pequenos preços, grandes achados: utilidades que valem cada centavo.',
  about='Achadinhos são produtos baratos e úteis que o nosso time garimpou: utilidades para casa, acessórios, presentes e itens do dia a dia com preço baixo e boa avaliação. Bom para completar o carrinho ou presentear sem gastar muito.',
  related='frete-gratis,50-porcento-off,organizacao,cozinha'
  WHERE slug='achadinhos' AND featured_rank IS NULL;
UPDATE tags SET featured_rank=5, color='#4F46E5', emoji='📺',
  tagline='TVs inteligentes com os melhores preços, de 32 a 85 polegadas.',
  about='Smart TVs de todas as marcas e tamanhos com desconto. Compare resolução (Full HD, 4K), sistema (Google TV, Tizen, webOS, Roku) e o tamanho ideal para a distância do sofá antes de escolher. O preço de TV costuma cair bastante em datas como Black Friday e Copa.',
  related='4k,samsung,eletronicos,caixa-de-som'
  WHERE slug='smart-tv' AND featured_rank IS NULL;
UPDATE tags SET featured_rank=6, color='#D97706', emoji='🍟',
  tagline='Air fryers e fritadeiras elétricas para cozinhar mais rápido e com menos óleo.',
  about='Air fryers e fritadeiras elétricas com desconto. Na hora de escolher, olhe a capacidade do cesto (de 3 a 12 litros), a potência e se a voltagem é 110 V, 220 V ou bivolt. Modelos com cesto antiaderente e partes que vão à lava-louças dão menos trabalho no dia a dia.',
  related='cozinha,eletrodomestico,antiaderente,inox'
  WHERE slug='fritadeira' AND featured_rank IS NULL;

-- Emojis das demais principais (aparecem nos atalhos e nos cartões).
UPDATE tags SET emoji='🎟️' WHERE slug='cupom' AND emoji IS NULL;
UPDATE tags SET emoji='🖼️' WHERE slug='decoracao' AND emoji IS NULL;
UPDATE tags SET emoji='🏠' WHERE slug='casa' AND emoji IS NULL;
UPDATE tags SET emoji='🍳' WHERE slug='cozinha' AND emoji IS NULL;
UPDATE tags SET emoji='🧺' WHERE slug='eletrodomestico' AND emoji IS NULL;
UPDATE tags SET emoji='🧽' WHERE slug='limpeza' AND emoji IS NULL;
UPDATE tags SET emoji='🗂️' WHERE slug='organizacao' AND emoji IS NULL;
UPDATE tags SET emoji='☕' WHERE slug='cafe' AND emoji IS NULL;
UPDATE tags SET emoji='🧊' WHERE slug='geladeira' AND emoji IS NULL;
UPDATE tags SET emoji='❄️' WHERE slug='ar-condicionado' AND emoji IS NULL;
UPDATE tags SET emoji='🔌' WHERE slug='eletronicos' AND emoji IS NULL;
UPDATE tags SET emoji='📱' WHERE slug='smartphone' AND emoji IS NULL;
UPDATE tags SET emoji='💻' WHERE slug='notebook' AND emoji IS NULL;
UPDATE tags SET emoji='🎧' WHERE slug='fone-de-ouvido' AND emoji IS NULL;
UPDATE tags SET emoji='📶' WHERE slug='bluetooth' AND emoji IS NULL;
UPDATE tags SET emoji='🎮' WHERE slug='gamer' AND emoji IS NULL;
UPDATE tags SET emoji='📷' WHERE slug='camera' AND emoji IS NULL;
UPDATE tags SET emoji='🖥️' WHERE slug='monitor' AND emoji IS NULL;
UPDATE tags SET emoji='🔊' WHERE slug='caixa-de-som' AND emoji IS NULL;
UPDATE tags SET emoji='💄' WHERE slug='beleza' AND emoji IS NULL;
UPDATE tags SET emoji='🧴' WHERE slug IN ('cuidados-pessoais','hidratante') AND emoji IS NULL;
UPDATE tags SET emoji='🌸' WHERE slug='perfume' AND emoji IS NULL;
UPDATE tags SET emoji='💇' WHERE slug IN ('cabelo','shampoo') AND emoji IS NULL;
UPDATE tags SET emoji='💋' WHERE slug='maquiagem' AND emoji IS NULL;
UPDATE tags SET emoji='🫧' WHERE slug='desodorante' AND emoji IS NULL;
UPDATE tags SET emoji='👕' WHERE slug IN ('moda','camiseta','moda-masculina') AND emoji IS NULL;
UPDATE tags SET emoji='👗' WHERE slug='moda-feminina' AND emoji IS NULL;
UPDATE tags SET emoji='👟' WHERE slug='tenis' AND emoji IS NULL;
UPDATE tags SET emoji='🎒' WHERE slug='mochila' AND emoji IS NULL;
UPDATE tags SET emoji='⌚' WHERE slug='relogio' AND emoji IS NULL;
UPDATE tags SET emoji='⚽' WHERE slug='esporte' AND emoji IS NULL;
UPDATE tags SET emoji='🩺' WHERE slug='saude' AND emoji IS NULL;
UPDATE tags SET emoji='🏃' WHERE slug='corrida' AND emoji IS NULL;
UPDATE tags SET emoji='💊' WHERE slug='suplemento' AND emoji IS NULL;
UPDATE tags SET emoji='🏋️' WHERE slug IN ('fitness','academia') AND emoji IS NULL;
UPDATE tags SET emoji='🥛' WHERE slug IN ('whey-protein','creatina') AND emoji IS NULL;
UPDATE tags SET emoji='🧸' WHERE slug IN ('infantil','brinquedo') AND emoji IS NULL;
UPDATE tags SET emoji='🍼' WHERE slug='bebe' AND emoji IS NULL;
