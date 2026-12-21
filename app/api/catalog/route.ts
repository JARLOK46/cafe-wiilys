export const dynamic = "force-dynamic";

async function readCatalog(path: string) {
  const base = process.env.SUPABASE_URL;
  const apikey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!base || !apikey?.startsWith("sb_publishable_")) throw new Error("Falta configurar Supabase");

  const response = await fetch(new URL("/rest/v1/" + path, base), {
    headers: { apikey },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Error de lectura del catálogo");
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error("Catálogo incompleto");
  return rows;
}

export async function GET() {
  try {
    const [menu, tables] = await Promise.all([
      readCatalog("products?select=id,category,name,price,description,allow_strength&order=display_order.asc"),
      readCatalog("dining_tables?select=id,zone,seats&order=id.asc"),
    ]);
    return Response.json({ menu, tables },{headers:{"Cache-Control":"no-store"}});
  } catch {
    return Response.json({ error: "Catálogo no disponible" }, { status: 503 });
  }
}
