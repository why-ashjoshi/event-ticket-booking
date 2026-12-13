import { createRequire } from 'node:module';
import { Router } from 'express';
import { openapi } from './openapi.js';

const require = createRequire(import.meta.url);
const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Event Ticket Booking API · Swagger UI</title>
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="/api-docs/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/api-docs/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({
      dom_id: '#swagger-ui',
      url: '/openapi.json',
      deepLinking: true,
      validatorUrl: null,
      persistAuthorization: false,
      queryConfigEnabled: false
    });
  </script>
</body>
</html>`;

export function createDocsRouter() {
  const router = Router();
  router.get('/openapi.json', (_request, response) => response.json(openapi));
  router.get('/api-docs', (_request, response) => response.type('html').send(page));
  for (const filename of ['swagger-ui.css', 'swagger-ui-bundle.js']) {
    const path = require.resolve('swagger-ui-dist/' + filename);
    router.get('/api-docs/' + filename, (_request, response) => response.sendFile(path));
  }
  return router;
}
