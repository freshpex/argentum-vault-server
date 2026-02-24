// tests/integration/auth.test.ts
import request from 'supertest';
import app from '../../src/index';

/**
 * Auth Integration Tests
 *
 * These tests require a running PostgreSQL and Redis instance.
 * Run with: DATABASE_URL=... npm run test -- tests/integration/auth.test.ts
 *
 * For CI, the GitHub Actions workflow provisions these services automatically.
 */
describe('Auth API Integration', () => {
  const testUser = {
    email: `test-${Date.now()}@example.com`,
    password: 'TestP@ssw0rd!23',
    firstName: 'Test',
    lastName: 'User',
    phone: '+1-555-000-9999',
    dateOfBirth: '1990-01-01',
  };

  describe('POST /api/auth/register', () => {
    it('should register a new user', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send(testUser)
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveProperty('user');
      expect(res.body.data.user.email).toBe(testUser.email);
      expect(res.body.data.user).not.toHaveProperty('passwordHash');
    });

    it('should reject duplicate email', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send(testUser)
        .expect(409);

      expect(res.body.success).toBe(false);
    });

    it('should reject invalid email format', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...testUser, email: 'not-valid' })
        .expect(400);

      expect(res.body.success).toBe(false);
    });

    it('should reject weak password', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...testUser, email: 'weak@example.com', password: '123' })
        .expect(400);

      expect(res.body.success).toBe(false);
    });
  });

  describe('POST /api/auth/login', () => {
    it('should login with valid credentials', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: testUser.email,
          password: testUser.password,
        })
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveProperty('accessToken');
      expect(res.body.data).toHaveProperty('refreshToken');
      expect(res.body.data).toHaveProperty('user');
    });

    it('should reject wrong password', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: testUser.email,
          password: 'WrongP@ssw0rd!',
        })
        .expect(401);

      expect(res.body.success).toBe(false);
    });

    it('should reject non-existent user', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'nobody@example.com',
          password: 'AnyP@ssw0rd!',
        })
        .expect(401);

      expect(res.body.success).toBe(false);
    });
  });

  describe('GET /health', () => {
    it('should return health status', async () => {
      const res = await request(app)
        .get('/health')
        .expect(200);

      expect(res.body.status).toBe('ok');
      expect(res.body).toHaveProperty('timestamp');
      expect(res.body).toHaveProperty('uptime');
    });
  });

  describe('GET /status', () => {
    it('should return service status', async () => {
      const res = await request(app)
        .get('/status')
        .expect(200);

      expect(res.body.service).toBe('Argentum Vault Bank API');
      expect(res.body.version).toBe('1.0.0');
    });
  });

  describe('404 Handler', () => {
    it('should return 404 for unknown routes', async () => {
      const res = await request(app)
        .get('/api/nonexistent')
        .expect(404);

      expect(res.body.error).toBe('Not Found');
      expect(res.body.code).toBe('NOT_FOUND');
    });
  });
});
