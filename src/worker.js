import { onRequestGet } from "../functions/api/fares.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/fares") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
      return onRequestGet({ request, waitUntil: ctx.waitUntil.bind(ctx) });
    }
    return env.ASSETS.fetch(request);
  },
};
