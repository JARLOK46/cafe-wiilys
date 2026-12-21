create table public.products (
  id text primary key,
  category text not null,
  name text not null,
  price integer check (price > 0),
  description text not null default '',
  display_order integer not null unique
);

comment on column public.products.price is 'COP. NULL indica que el precio todavía no se ha confirmado.';

create table public.dining_tables (
  id smallint primary key,
  zone text not null,
  seats smallint not null check (seats > 0)
);

alter table public.products enable row level security;
alter table public.dining_tables enable row level security;

revoke all on public.products, public.dining_tables from public, anon, authenticated;
grant select on public.products, public.dining_tables to anon, authenticated;

create policy read_products on public.products for select to anon, authenticated using (true);
create policy read_tables on public.dining_tables for select to anon, authenticated using (true);

insert into public.products (id, category, name, price, description, display_order) values
  ('cafe-caliente-cafe-tradicional', 'Café caliente', 'Café tradicional', 4000, '', 1),
  ('cafe-caliente-cafe-montanero', 'Café caliente', 'Café montañero', 4500, '', 2),
  ('cafe-caliente-cafe-americano-doble', 'Café caliente', 'Café americano doble', 6000, '', 3),
  ('cafe-caliente-cafe-chaqueta', 'Café caliente', 'Café chaqueta', 8000, 'Canela, panela y estrella de anís', 4),
  ('cafe-caliente-carajillo', 'Café caliente', 'Carajillo', 10500, 'Brandy o aguardiente', 5),
  ('cafe-caliente-expresso', 'Café caliente', 'Expresso', 4000, '', 6),
  ('cafe-caliente-macchiato', 'Café caliente', 'Macchiato', 4500, '', 7),
  ('cafe-caliente-cortado', 'Café caliente', 'Cortado', 7000, 'Café con leche condensada', 8),
  ('cafe-caliente-cafe-nevado', 'Café caliente', 'Café nevado', 9000, 'Expresso con chantilly', 9),
  ('cafe-caliente-cafe-bombon', 'Café caliente', 'Café bombón', 9500, 'Expresso, chantilly y leche condensada', 10),
  ('cafe-caliente-cafe-irlandes', 'Café caliente', 'Café irlandés', 12000, 'Expresso, whiskey, chantilly', 11),
  ('cafe-caliente-cafe-con-leche', 'Café caliente', 'Café con leche', 5000, '', 12),
  ('cafe-caliente-cappuccino-tradicional', 'Café caliente', 'Cappuccino tradicional', 7000, '', 13),
  ('cafe-caliente-cappuccino-elegible', 'Café caliente', 'Cappuccino (elegible)', 9000, 'Vainilla, caramelo, arequipe o chantilly', 14),
  ('cafe-caliente-cappuccino-con-licor', 'Café caliente', 'Cappuccino con licor', 12000, 'Crema de whiskey, amaretto o brandy', 15),
  ('cafe-caliente-mocaccino-tradicional', 'Café caliente', 'Mocaccino tradicional', 8000, '', 16),
  ('cafe-caliente-mocaccino-elegible', 'Café caliente', 'Mocaccino (elegible)', 10000, '', 17),
  ('cafe-caliente-mocaccino-con-licor', 'Café caliente', 'Mocaccino con licor', 14000, 'Crema de whiskey, amaretto o brandy', 18),
  ('aromaticas-aromatica-tradicional', 'Aromáticas', 'Aromática tradicional', 3500, '', 19),
  ('aromaticas-panelita', 'Aromáticas', 'Panelita', 3500, '', 20),
  ('aromaticas-anti-covid', 'Aromáticas', 'Anti-covid', 4500, 'Panelita, limón y jengibre', 21),
  ('aromaticas-aromatica-de-frutas', 'Aromáticas', 'Aromática de frutas', 9000, '', 22),
  ('aromaticas-aromatica-de-frutos-deshidratados', 'Aromáticas', 'Aromática de frutos deshidratados', 9000, '', 23),
  ('especiales-calientes-caspiroleta', 'Especiales calientes', 'Caspiroleta', 14000, '', 24),
  ('especiales-calientes-chocolate-en-agua', 'Especiales calientes', 'Chocolate en agua', 4500, '', 25),
  ('especiales-calientes-chocolate-en-leche', 'Especiales calientes', 'Chocolate en leche', 6000, '', 26),
  ('especiales-calientes-chocolate-con-masmelos', 'Especiales calientes', 'Chocolate con masmelos', 9000, '', 27),
  ('especiales-calientes-te-chai', 'Especiales calientes', 'Té chai', 9000, '', 28),
  ('especiales-calientes-teterito', 'Especiales calientes', 'Teterito', 7000, '', 29),
  ('especiales-calientes-milo', 'Especiales calientes', 'Milo', 6500, '', 30),
  ('especiales-calientes-canelazo', 'Especiales calientes', 'Canelazo', 6000, '', 31),
  ('especiales-calientes-canelazo-con-licor', 'Especiales calientes', 'Canelazo con licor', 10000, 'Aguardiente o brandy', 32),
  ('especiales-calientes-brandy-con-leche', 'Especiales calientes', 'Brandy con leche', 9000, '', 33),
  ('especiales-calientes-colada', 'Especiales calientes', 'Colada', 7000, '', 34),
  ('especiales-calientes-colada-con-tostadas', 'Especiales calientes', 'Colada con tostadas', 9000, '', 35),
  ('especiales-calientes-colada-de-sabor', 'Especiales calientes', 'Colada de sabor', 9000, 'Café, arequipe, chocolate, vainilla', 36),
  ('especiales-calientes-colada-con-queso', 'Especiales calientes', 'Colada con queso', 14000, '', 37),
  ('especiales-calientes-aguapanela-con-queso', 'Especiales calientes', 'Aguapanela con queso', 12000, '', 38),
  ('especiales-calientes-chocolate-con-queso', 'Especiales calientes', 'Chocolate con queso', 14000, '', 39),
  ('cafe-frio-cafe-frio', 'Café frío', 'Café frío', 5000, '', 40),
  ('cafe-frio-latte-frio', 'Café frío', 'Latte frío', 7000, '', 41),
  ('cafe-frio-punto-de-nieve', 'Café frío', 'Punto de nieve', 12000, 'Café, helado y chantilly', 42),
  ('cafe-frio-affogato', 'Café frío', 'Affogato', 15500, 'Café, helado, licor y chantilly', 43),
  ('cafe-frio-granizado-de-cafe', 'Café frío', 'Granizado de café', 13000, '', 44),
  ('cafe-frio-granizado-de-cafe-con-chantilly', 'Café frío', 'Granizado de café con chantilly', 14000, '', 45),
  ('cafe-frio-granizado-de-cafe-con-licor', 'Café frío', 'Granizado de café con licor', 17000, '', 46),
  ('especiales-frios-granizado-de-milo-o-chocolate', 'Especiales fríos', 'Granizado de Milo o chocolate', 14000, '', 47),
  ('especiales-frios-granizado-de-milo-o-chocolate-con-chantilly', 'Especiales fríos', 'Granizado de Milo o chocolate con chantilly', 15000, '', 48),
  ('especiales-frios-frappe', 'Especiales fríos', 'Frappé', 14500, 'Guanábana, maracuyá, fresa, mora o mango', 49),
  ('especiales-frios-frappe-tres-leches', 'Especiales fríos', 'Frappé tres leches', 17000, 'Leche, leche condensada, leche en polvo', 50),
  ('especiales-frios-maltada', 'Especiales fríos', 'Maltada', 16000, 'Chocolate, café, vainilla, Milo o arequipe', 51),
  ('especiales-frios-milo-frio', 'Especiales fríos', 'Milo frío', 11000, '', 52),
  ('especiales-frios-jugos-naturales-en-agua', 'Especiales fríos', 'Jugos naturales en agua', 8500, 'Guanábana, maracuyá, fresa, mora o mango', 53),
  ('especiales-frios-jugos-naturales-en-leche', 'Especiales fríos', 'Jugos naturales en leche', 10000, '', 54),
  ('especiales-frios-jugos-naturales-tres-leches', 'Especiales fríos', 'Jugos naturales tres leches', 12000, '', 55),
  ('limonadas-limonada-natural', 'Limonadas', 'Limonada natural', 9000, '', 56),
  ('limonadas-limonada-de-coco', 'Limonadas', 'Limonada de coco', 12500, '', 57),
  ('limonadas-limonada-de-mango-biche', 'Limonadas', 'Limonada de mango biche', 11000, '', 58),
  ('limonadas-limonada-cerezada', 'Limonadas', 'Limonada cerezada', 12000, '', 59),
  ('limonadas-limonada-de-hierbabuena', 'Limonadas', 'Limonada de hierbabuena', 11000, '', 60),
  ('helado-copa-de-helado', 'Helado', 'Copa de helado', 13000, '', 61),
  ('helado-copa-de-helado-con-frutas', 'Helado', 'Copa de helado con frutas', 15000, '', 62),
  ('helado-brownie-con-helado', 'Helado', 'Brownie con helado', 15000, '', 63),
  ('helado-vasito-de-helado', 'Helado', 'Vasito de helado', 5000, '', 64),
  ('cervezas-club-colombia-dorada', 'Cervezas', 'Club Colombia dorada', null, '', 65),
  ('cervezas-aguila-light', 'Cervezas', 'Águila Light', null, '', 66),
  ('cervezas-poker', 'Cervezas', 'Poker', null, '', 67),
  ('cervezas-michelado', 'Cervezas', 'Michelado', 2000, '', 68),
  ('gaseosas-tamarindo', 'Gaseosas', 'Tamarindo', 4500, '', 69),
  ('gaseosas-coca-cola', 'Gaseosas', 'Coca-Cola', 5000, '', 70),
  ('gaseosas-bretana', 'Gaseosas', 'Bretaña', 4500, '', 71),
  ('gaseosas-michelado', 'Gaseosas', 'Michelado', 2000, '', 72),
  ('otros-antojos-botella-con-agua', 'Otros antojos', 'Botella con agua', 4000, '', 73),
  ('otros-antojos-torta', 'Otros antojos', 'Torta', 8500, 'Banano, semillas de amapola', 74);

insert into public.dining_tables (id, zone, seats) values
  (1, 'Patio', 3),
  (2, 'Patio', 4),
  (3, 'Patio', 3),
  (4, 'Patio', 4),
  (5, 'Patio', 4),
  (6, 'Calle', 4),
  (7, 'Calle', 4),
  (8, 'Calle', 4),
  (9, 'Calle', 4),
  (10, 'Barra', 4),
  (11, 'Árbol', 4);
