// prisma/seed.ts
// Argentum Vault Bank — Database Seed Script
// Matches schema.prisma exactly

import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import crypto from 'crypto';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding Argentum Vault Bank database...\n');

  // ── Clean existing data (order matters for FK constraints) ───────────────
  await prisma.ledgerEntry.deleteMany();
  await prisma.transaction.deleteMany();
  await prisma.scheduledPayment.deleteMany();
  await prisma.loan.deleteMany();
  await prisma.card.deleteMany();
  await prisma.beneficiary.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.notificationPreference.deleteMany();
  await prisma.fraudDetectionLog.deleteMany();
  await prisma.complianceFlag.deleteMany();
  await prisma.kYCDocument.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.session.deleteMany();
  await prisma.loginAttempt.deleteMany();
  await prisma.device.deleteMany();
  await prisma.address.deleteMany();
  await prisma.account.deleteMany();
  await prisma.user.deleteMany();

  console.log('  ✓ Cleaned existing data');

  // ── Password hashing ────────────────────────────────────────────────────
  const customerPassword = await argon2.hash('Customer@123456', {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  const adminPassword = await argon2.hash('Admin@123456789', {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  // ── Create Admin User ───────────────────────────────────────────────────
  const admin = await prisma.user.create({
    data: {
      email: 'admin@argentumvault.com',
      passwordHash: adminPassword,
      firstName: 'System',
      lastName: 'Administrator',
      phone: '+15550000001',
      dateOfBirth: new Date('1985-03-15'),
      role: 'ADMIN',
      status: 'ACTIVE',
      kycStatus: 'APPROVED',
      mfaEnabled: false,
    },
  });
  console.log(`  ✓ Admin user created: ${admin.email}`);

  // ── Create Demo Customer 1 ─────────────────────────────────────────────
  const john = await prisma.user.create({
    data: {
      email: 'john.doe@example.com',
      passwordHash: customerPassword,
      firstName: 'John',
      lastName: 'Doe',
      phone: '+15551234567',
      dateOfBirth: new Date('1990-05-15'),
      role: 'CUSTOMER',
      status: 'ACTIVE',
      kycStatus: 'APPROVED',
      mfaEnabled: false,
    },
  });

  await prisma.address.create({
    data: {
      userId: john.id,
      type: 'HOME',
      street: '123 Wall Street, Apt 4B',
      city: 'New York',
      state: 'NY',
      postalCode: '10005',
      country: 'United States',
    },
  });

  console.log(`  ✓ Customer created: ${john.email}`);

  // ── Create Demo Customer 2 ─────────────────────────────────────────────
  const sarah = await prisma.user.create({
    data: {
      email: 'sarah.williams@example.com',
      passwordHash: customerPassword,
      firstName: 'Sarah',
      lastName: 'Williams',
      phone: '+15559876543',
      dateOfBirth: new Date('1988-11-22'),
      role: 'CUSTOMER',
      status: 'ACTIVE',
      kycStatus: 'APPROVED',
      mfaEnabled: false,
    },
  });
  console.log(`  ✓ Customer created: ${sarah.email}`);

  // ── Create Demo Customer 3 (Pending KYC) ───────────────────────────────
  const michael = await prisma.user.create({
    data: {
      email: 'michael.chen@example.com',
      passwordHash: customerPassword,
      firstName: 'Michael',
      lastName: 'Chen',
      phone: '+15554567890',
      dateOfBirth: new Date('1995-07-08'),
      role: 'CUSTOMER',
      status: 'ACTIVE',
      kycStatus: 'PENDING_DOCUMENTS',
      mfaEnabled: false,
    },
  });
  console.log(`  ✓ Customer created: ${michael.email} (KYC Pending)`);

  // ── Create Accounts for John ────────────────────────────────────────────
  const johnChecking = await prisma.account.create({
    data: {
      userId: john.id,
      accountNumber: '7892004521',
      routingNumber: '021000021',
      type: 'CHECKING',
      status: 'ACTIVE',
      balance: BigInt(2847653),
      availableBalance: BigInt(2647653),
      currency: 'USD',
      interestRate: 0.010,
    },
  });

  const johnSavings = await prisma.account.create({
    data: {
      userId: john.id,
      accountNumber: '7892008834',
      routingNumber: '021000021',
      type: 'SAVINGS',
      status: 'ACTIVE',
      balance: BigInt(15234100),
      availableBalance: BigInt(15234100),
      currency: 'USD',
      interestRate: 4.500,
    },
  });

  const johnBusiness = await prisma.account.create({
    data: {
      userId: john.id,
      accountNumber: '7892002290',
      routingNumber: '021000021',
      type: 'BUSINESS',
      status: 'ACTIVE',
      balance: BigInt(8912400),
      availableBalance: BigInt(8412400),
      currency: 'USD',
      interestRate: 0.500,
    },
  });

  console.log('  ✓ 3 accounts created for John');

  // ── Create Accounts for Sarah ───────────────────────────────────────────
  await prisma.account.create({
    data: {
      userId: sarah.id,
      accountNumber: '7892007823',
      routingNumber: '021000021',
      type: 'CHECKING',
      status: 'ACTIVE',
      balance: BigInt(1245000),
      availableBalance: BigInt(1245000),
      currency: 'USD',
      interestRate: 0.010,
    },
  });

  await prisma.account.create({
    data: {
      userId: sarah.id,
      accountNumber: '7892005567',
      routingNumber: '021000021',
      type: 'SAVINGS',
      status: 'ACTIVE',
      balance: BigInt(4567800),
      availableBalance: BigInt(4567800),
      currency: 'USD',
      interestRate: 4.500,
    },
  });

  console.log('  ✓ 2 accounts created for Sarah');

  // ── Create Cards ────────────────────────────────────────────────────────
  await prisma.card.create({
    data: {
      accountId: johnChecking.id,
      type: 'DEBIT',
      status: 'ACTIVE',
      cardNumber: 'enc_4521000000004521',
      expiryDate: '09/26',
      cvv: await argon2.hash('847'),
      cardHolderName: 'JOHN DOE',
      expiresAt: new Date('2026-09-30'),
      dailyLimit: BigInt(500000),
      monthlyLimit: BigInt(2000000),
    },
  });

  await prisma.card.create({
    data: {
      accountId: johnChecking.id,
      type: 'CREDIT',
      status: 'ACTIVE',
      cardNumber: 'enc_9832000000009832',
      expiryDate: '12/27',
      cvv: await argon2.hash('351'),
      cardHolderName: 'JOHN DOE',
      expiresAt: new Date('2027-12-31'),
      dailyLimit: BigInt(1000000),
      monthlyLimit: BigInt(5000000),
    },
  });

  await prisma.card.create({
    data: {
      accountId: johnChecking.id,
      type: 'VIRTUAL',
      status: 'ACTIVE',
      cardNumber: 'enc_1156000000001156',
      expiryDate: '03/27',
      cvv: await argon2.hash('629'),
      cardHolderName: 'JOHN DOE',
      expiresAt: new Date('2027-03-31'),
      dailyLimit: BigInt(100000),
      monthlyLimit: BigInt(500000),
      isVirtual: true,
    },
  });

  console.log('  ✓ 3 cards created for John');

  // ── Create Beneficiaries ────────────────────────────────────────────────
  await prisma.beneficiary.create({
    data: {
      userId: john.id,
      name: 'Sarah Williams',
      type: 'EXTERNAL',
      bankName: 'Chase Bank',
      accountNumber: 'enc_7892007823',
      routingNumber: '021000021',
    },
  });

  await prisma.beneficiary.create({
    data: {
      userId: john.id,
      name: 'Acme Corp',
      type: 'EXTERNAL',
      bankName: 'Bank of America',
      accountNumber: 'enc_4412000044',
      routingNumber: '026009593',
    },
  });

  await prisma.beneficiary.create({
    data: {
      userId: john.id,
      name: 'Global Trade Ltd',
      type: 'WIRE',
      bankName: 'HSBC UK',
      accountNumber: 'enc_GB29NWBK601613',
      swift: 'HBUKGB4B',
    },
  });

  console.log('  ✓ 3 beneficiaries created for John');

  // ── Create Transactions ─────────────────────────────────────────────────
  const txRef = () =>
    `TXN-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  const transactions = [
    {
      transactionId: txRef(),
      fromAccountId: johnChecking.id,
      type: 'DEBIT' as const,
      status: 'COMPLETED' as const,
      amount: BigInt(1599),
      currency: 'USD',
      description: 'Netflix Subscription',
      reference: 'NFLX-2024-01',
    },
    {
      transactionId: txRef(),
      toAccountId: johnChecking.id,
      type: 'CREDIT' as const,
      status: 'COMPLETED' as const,
      amount: BigInt(525000),
      currency: 'USD',
      description: 'Salary Deposit - Acme Inc',
      reference: 'SAL-2024-01',
    },
    {
      transactionId: txRef(),
      fromAccountId: johnChecking.id,
      type: 'DEBIT' as const,
      status: 'COMPLETED' as const,
      amount: BigInt(8499),
      currency: 'USD',
      description: 'Amazon.com Purchase',
      reference: 'AMZ-2024-001',
    },
    {
      transactionId: txRef(),
      fromAccountId: johnChecking.id,
      type: 'DEBIT' as const,
      status: 'COMPLETED' as const,
      amount: BigInt(12350),
      currency: 'USD',
      description: 'Electric Bill - ConEd',
      reference: 'CONED-2024-01',
    },
    {
      transactionId: txRef(),
      fromAccountId: johnSavings.id,
      toAccountId: johnChecking.id,
      type: 'TRANSFER' as const,
      status: 'COMPLETED' as const,
      amount: BigInt(100000),
      currency: 'USD',
      description: 'Transfer from Savings',
    },
    {
      transactionId: txRef(),
      fromAccountId: johnChecking.id,
      type: 'DEBIT' as const,
      status: 'PENDING' as const,
      amount: BigInt(4527),
      currency: 'USD',
      description: 'Whole Foods Market',
    },
    {
      transactionId: txRef(),
      fromAccountId: johnBusiness.id,
      type: 'WIRE_TRANSFER' as const,
      status: 'COMPLETED' as const,
      amount: BigInt(250000),
      fee: BigInt(2500),
      currency: 'USD',
      description: 'Wire Transfer - Vendor Payment',
      reference: 'WIRE-2024-001',
    },
  ];

  for (const tx of transactions) {
    await prisma.transaction.create({ data: tx });
  }

  console.log(`  ✓ ${transactions.length} transactions created`);

  // ── Create Notifications ────────────────────────────────────────────────
  await prisma.notification.create({
    data: {
      userId: john.id,
      type: 'TRANSACTION_ALERT',
      title: 'Salary Received',
      message: 'You received $5,250.00 from Acme Inc',
      channels: ['IN_APP'],
      isRead: true,
      readAt: new Date(),
    },
  });

  await prisma.notification.create({
    data: {
      userId: john.id,
      type: 'SECURITY_ALERT',
      title: 'New Login Detected',
      message: 'A new login from Chrome on Windows was detected',
      channels: ['IN_APP', 'EMAIL'],
      isRead: false,
    },
  });

  await prisma.notification.create({
    data: {
      userId: john.id,
      type: 'ACCOUNT_UPDATE',
      title: 'Statement Ready',
      message: 'Your January 2024 statement is available for download',
      channels: ['IN_APP'],
      isRead: false,
    },
  });

  await prisma.notification.create({
    data: {
      userId: john.id,
      type: 'VERIFICATION_REQUIRED',
      title: 'Complete KYC',
      message: 'Upload proof of address to unlock full features',
      channels: ['IN_APP', 'EMAIL'],
      isRead: false,
    },
  });

  console.log('  ✓ 4 notifications created');

  // ── Create Notification Preferences ─────────────────────────────────────
  await prisma.notificationPreference.create({
    data: {
      userId: john.id,
      emailNotifications: true,
      smsNotifications: false,
      pushNotifications: true,
      inAppNotifications: true,
      transactionAlerts: true,
      securityAlerts: true,
      marketingEmails: false,
    },
  });

  await prisma.notificationPreference.create({
    data: {
      userId: sarah.id,
      emailNotifications: true,
      smsNotifications: true,
      pushNotifications: true,
      inAppNotifications: true,
      transactionAlerts: true,
      securityAlerts: true,
      marketingEmails: true,
    },
  });

  console.log('  ✓ Notification preferences set for John & Sarah');

  // ── Create KYC Document for Michael ─────────────────────────────────────
  await prisma.kYCDocument.create({
    data: {
      userId: michael.id,
      type: 'PASSPORT',
      documentNumber: 'P12345678',
      issuingCountry: 'US',
      expiryDate: new Date('2028-06-15'),
      fileUrl: 'https://storage.example.com/kyc/passport-front.jpg',
      verificationStatus: 'PENDING',
    },
  });

  console.log('  ✓ KYC document submitted for Michael');

  // ── Create Audit Logs ───────────────────────────────────────────────────
  await prisma.auditLog.create({
    data: {
      userId: john.id,
      action: 'LOGIN',
      resourceType: 'SESSION',
      resourceId: john.id,
      ipAddress: '192.168.1.45',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0',
      result: 'SUCCESS',
    },
  });

  await prisma.auditLog.create({
    data: {
      userId: admin.id,
      action: 'ACCOUNT_CHANGE',
      resourceType: 'USER',
      resourceId: sarah.id,
      ipAddress: '10.0.0.1',
      userAgent: 'Admin Dashboard',
      changes: JSON.stringify({
        kycStatus: { from: 'UNDER_REVIEW', to: 'APPROVED' },
      }),
      result: 'SUCCESS',
    },
  });

  await prisma.auditLog.create({
    data: {
      userId: john.id,
      action: 'TRANSACTION',
      resourceType: 'TRANSACTION',
      resourceId: transactions[4].transactionId,
      ipAddress: '192.168.1.45',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0',
      changes: JSON.stringify({ amount: 100000, type: 'TRANSFER' }),
      result: 'SUCCESS',
    },
  });

  console.log('  ✓ 3 audit log entries created');

  // ── Create Fraud Detection Log ──────────────────────────────────────────
  await prisma.fraudDetectionLog.create({
    data: {
      transactionId: transactions[6].transactionId,
      accountId: johnBusiness.id,
      riskScore: 35,
      riskLevel: 'MEDIUM',
      indicators: JSON.stringify(['LARGE_AMOUNT', 'WIRE_TRANSFER']),
      isBlocked: false,
    },
  });

  console.log('  ✓ 1 fraud detection log created');

  // ── Summary ─────────────────────────────────────────────────────────────
  console.log('\n═══════════════════════════════════════════════');
  console.log('🏦 Argentum Vault Bank — Seed Complete!');
  console.log('═══════════════════════════════════════════════');
  console.log(`
  Demo Credentials:
  ──────────────────
  Admin:     admin@argentumvault.com    / Admin@123456789
  Customer:  john.doe@example.com       / Customer@123456
  Customer:  sarah.williams@example.com / Customer@123456
  Customer:  michael.chen@example.com   / Customer@123456

  Data Summary:
  ──────────────────
  Users:              4 (1 admin + 3 customers)
  Accounts:           5
  Cards:              3 (debit + credit + virtual)
  Beneficiaries:      3
  Transactions:       ${transactions.length}
  Notifications:      4
  KYC Documents:      1 (pending)
  Audit Logs:         3
  Fraud Logs:         1
  `);
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
