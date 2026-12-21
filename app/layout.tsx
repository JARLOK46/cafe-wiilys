import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-700.css";
import "./globals.css";

export const metadata = {
  title: "Willy’s · La Plancha",
  description: "Mesas y pedidos de Café Willy’s",
  icons:{apple:"/icon-180.png",icon:"/icon-192.png"},
  appleWebApp:{capable:true,title:"Willy’s",statusBarStyle:"default"}
};
export default function Layout({children}:{children:React.ReactNode}) {
  return <html lang="es"><body>{children}</body></html>;
}
