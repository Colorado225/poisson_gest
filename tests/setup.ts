// Environnement de test : moteur embarqué PGlite en mémoire, aucun seed
// implicite (chaque suite installe ses données via seedDemoData).
process.env.DATABASE_URL = '';
delete process.env.DATABASE_URL;
process.env.DATABASE_URL_UNPOOLED = '';
delete process.env.DATABASE_URL_UNPOOLED;
process.env.PGLITE_DATA_DIR = 'memory://';
process.env.SEED_DEMO_DATA = 'false';
process.env.APP_ENV = 'test';
process.env.AUTH_SECRET = 'test-secret-at-least-32-characters-long-value';
