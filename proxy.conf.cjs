// Spring uses root-relative redirects. Keep XHR redirects inside the auth proxy
// so /login remains the Angular page and the response URL identifies the outcome.
module.exports = {
  // generation-backend-python (Flask, Port 5000) hat kein CORS — über den Proxy
  // ist der Aufruf same-origin. /generation-api/jobs/… → /api/jobs/…
  '/generation-api/**': {
    target: 'http://localhost:5000',
    secure: false,
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/generation-api/, '/api'),
  },
  '/auth/**': {
    target: 'http://localhost:8080',
    secure: false,
    changeOrigin: false,
    rewrite: (path) => path.replace(/^\/auth/, ''),
    configure: (proxy) => {
      proxy.on('proxyRes', (response, request) => {
        const location = response.headers.location;
        if (!location) return;
        const upstream = new URL(location, 'http://localhost:8080');
        const localOrigins = ['http://localhost:8080', `http://${request.headers.host}`];
        if (localOrigins.includes(upstream.origin)) {
          response.headers.location = `/auth${upstream.pathname}${upstream.search}${upstream.hash}`;
        }
      });
    },
  },
};
