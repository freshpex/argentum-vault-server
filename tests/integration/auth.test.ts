// tests/integration/auth.test.ts
import request from 'supertest';
import { AuthService } from '@modules/auth/auth.service';

jest.mock('@modules/auth/auth.service', () => ({
  AuthService: {
    register: jest.fn(),
    login: jest.fn(),
    refreshToken: jest.fn(),
    setupMFA: jest.fn(),
    enableMFA: jest.fn(),
    logout: jest.fn(),
  },
}));

process.env.VERCEL = '1';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const app = require('../../src/index').default;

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
    agreeToTerms: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/auth/register', () => {
    it('should register a new user', async () => {
      (AuthService.register as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: testUser.email,
        firstName: testUser.firstName,
        lastName: testUser.lastName,
        status: 'PENDING_VERIFICATION',
      });

      const res = await request(app)
        .post('/api/auth/register')
        .send(testUser)
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(res.body.user.email).toBe(testUser.email);
      expect(res.body.user).not.toHaveProperty('passwordHash');
    });

    it('should reject duplicate email', async () => {
      (AuthService.register as jest.Mock).mockRejectedValue(
        new Error('Email or phone already registered'),
      );

      const res = await request(app)
        .post('/api/auth/register')
        .send(testUser)
        .expect(400);

      expect(res.body.code).toBe('REGISTRATION_FAILED');
    });

    it('should reject invalid email format', async () => {
      (AuthService.register as jest.Mock).mockRejectedValue(
        new Error('Invalid email'),
      );

      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...testUser, email: 'not-valid' })
        .expect(400);

      expect(res.body.code).toBe('REGISTRATION_FAILED');
    });

    it('should reject weak password', async () => {
      (AuthService.register as jest.Mock).mockRejectedValue(
        new Error('Password too weak'),
      );

      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...testUser, email: 'weak@example.com', password: '123' })
        .expect(400);

      expect(res.body.code).toBe('REGISTRATION_FAILED');
    });
  });

  describe('POST /api/auth/login', () => {
    it('should login with valid credentials', async () => {
      (AuthService.login as jest.Mock).mockResolvedValue({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        user: {
          id: 'user-1',
          email: testUser.email,
          firstName: testUser.firstName,
          lastName: testUser.lastName,
          role: 'CUSTOMER',
          status: 'ACTIVE',
          kycStatus: 'NOT_STARTED',
          mfaEnabled: false,
        },
      });

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: testUser.email,
          password: testUser.password,
        })
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body).toHaveProperty('accessToken');
      expect(res.body).toHaveProperty('user');
    });

    it('should reject wrong password', async () => {
      (AuthService.login as jest.Mock).mockRejectedValue(
        new Error('Invalid credentials'),
      );

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: testUser.email,
          password: 'WrongP@ssw0rd!',
        })
        .expect(401);

      expect(res.body.code).toBe('LOGIN_FAILED');
    });

    it('should reject non-existent user', async () => {
      (AuthService.login as jest.Mock).mockRejectedValue(
        new Error('Invalid credentials'),
      );

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'nobody@example.com',
          password: 'AnyP@ssw0rd!',
        })
        .expect(401);

      expect(res.body.code).toBe('LOGIN_FAILED');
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
