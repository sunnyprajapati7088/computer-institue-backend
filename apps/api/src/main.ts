import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { AppConfig } from './config/app-config.js';
import { EnvValidationError, loadEnv } from './config/env.schema.js';
import { loadDotEnv } from './config/load-dotenv.js';

async function bootstrap(): Promise<void> {
  loadDotEnv();
  let production = false;
  try {
    production = loadEnv().NODE_ENV === 'production'; // fail fast, before Nest starts, with a readable list of bad variables
  } catch (err) {
    if (err instanceof EnvValidationError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    // JSON lines in production (Render log search); never logs bodies, cookies or headers.
    logger: new ConsoleLogger({
      json: production,
      colors: !production,
      logLevels: ['log', 'warn', 'error', 'fatal'],
    }),
  });
  configureApp(app);
  const { PORT } = app.get(AppConfig).env;

  const server = app.getHttpServer();
  server.keepAliveTimeout = 65_000; // above the proxy's idle timeout
  server.headersTimeout = 66_000;

  await app.listen(PORT, '0.0.0.0');
  new Logger('Bootstrap').log(
    `API listening on http://localhost:${PORT}/api/v1`,
  );
}

await bootstrap();
