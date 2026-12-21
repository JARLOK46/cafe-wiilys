const publishable = process.env.SUPABASE_PUBLISHABLE_KEY;
export default {
  turbopack:{root:process.cwd()}, devIndicators:false,
  env:{
    NEXT_PUBLIC_SUPABASE_URL:process.env.SUPABASE_URL ?? "",
    NEXT_PUBLIC_SUPABASE_KEY:publishable?.startsWith("sb_publishable_") ? publishable : ""
  }
};
