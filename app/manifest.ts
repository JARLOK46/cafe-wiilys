import type {MetadataRoute} from "next";
export default function manifest():MetadataRoute.Manifest{
  return {
    name:"Café Willy’s · La Plancha",short_name:"Willy’s",
    description:"Mesas, pedidos y alertas de Café Willy’s",lang:"es-CO",
    id:"/",scope:"/",start_url:"/",display:"standalone",
    background_color:"#fafafa",theme_color:"#202020",
    icons:[192,512].map(size=>({src:"/icon-"+size+".png",sizes:size+"x"+size,type:"image/png"}))
  };
}
