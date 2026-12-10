import { onRequestGet as fares } from "../functions/api/fares.js";
import { onRequestGet as route } from "../functions/api/route.js";

const API = { "/api/fares": fares, "/api/route": route };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const handler = API[url.pathname];
    if (handler) {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
      return handler({ request, waitUntil: ctx.waitUntil.bind(ctx) });
    }
    return env.ASSETS.fetch(request);
  },
};
