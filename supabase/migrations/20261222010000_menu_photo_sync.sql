-- Nombres literales de la carta de Willy’s y precios confirmados de cervezas.
-- Omitir la fila si administración ya cambió el nombre o el precio de partida.
update public.products as p
set name = c.new_name, price = c.new_price
from (values
  ('cafe-caliente-cafe-tradicional', 'Café tradicional', 4000, 'Café Tradicional', 4000),
  ('cafe-caliente-cafe-irlandes', 'Café irlandés', 12000, 'Café irlandes', 12000),
  ('cafe-caliente-cappuccino-con-licor', 'Cappuccino con licor', 12000, 'Capuccino con licor', 12000),
  ('aromaticas-aromatica-tradicional', 'Aromática tradicional', 3500, 'Aromatica tradicional', 3500),
  ('aromaticas-anti-covid', 'Anti-covid', 4500, 'Anti- covid', 4500),
  ('aromaticas-aromatica-de-frutas', 'Aromática de frutas', 9000, 'Aromatica de frutas', 9000),
  ('aromaticas-aromatica-de-frutos-deshidratados', 'Aromática de frutos deshidratados', 9000, 'Aromatica de frutos deshidratados', 9000),
  ('especiales-calientes-te-chai', 'Té chai', 9000, 'Te chai', 9000),
  ('especiales-calientes-canelazo-con-licor', 'Canelazo con licor', 10000, 'Canelazo con', 10000),
  ('especiales-calientes-colada-de-sabor', 'Colada de sabor', 9000, 'Colada de', 9000),
  ('especiales-frios-granizado-de-milo-o-chocolate', 'Granizado de Milo o chocolate', 14000, 'Granizado de milo o chocolate', 14000),
  ('especiales-frios-granizado-de-milo-o-chocolate-con-chantilly', 'Granizado de Milo o chocolate con chantilly', 15000, 'Con Chantilly', 15000),
  ('especiales-frios-frappe', 'Frappé', 14500, 'Frappé de:', 14500),
  ('especiales-frios-maltada', 'Maltada', 16000, 'Maltada de:', 16000),
  ('cervezas-club-colombia-dorada', 'Club Colombia dorada', null, 'Club colombia dorada', 6500),
  ('cervezas-aguila-light', 'Águila Light', null, 'Aguila light', 6000),
  ('cervezas-poker', 'Poker', null, 'Poker', 6000),
  ('gaseosas-coca-cola', 'Coca-Cola', 5000, 'Coca cola', 5000)
) as c(id, old_name, old_price, new_name, new_price)
where p.id = c.id
  and p.name = c.old_name
  and p.price is not distinct from c.old_price
returning p.id, p.name, p.price;
