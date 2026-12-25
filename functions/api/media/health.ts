interface MediaEnv {
  MEDIA_BUCKET?: R2Bucket;
}

export const onRequestGet: PagesFunction<MediaEnv> = async (context) => {
  return new Response(
    JSON.stringify({
      ok: true,
      runtime: "cloudflare-pages-functions",
      storage: "cloudflare-r2",
      bucket: "fieldforce-hub-media",
      hasBinding: Boolean(context.env.MEDIA_BUCKET),
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    }
  );
};
