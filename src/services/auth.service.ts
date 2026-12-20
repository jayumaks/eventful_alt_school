import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { AppDataSource } from '../config/database';
import { env } from '../config/env';
import { User } from '../entities/User';
import { conflict, unauthorized } from '../utils/errors';

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(100),
  role: z.enum(['creator', 'eventee']),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

const repo = () => AppDataSource.getRepository(User);

export const publicUser = (u: User) => ({ id: u.id, name: u.name, email: u.email, role: u.role, createdAt: u.createdAt });

export function signToken(user: Pick<User, 'id' | 'role'>): string {
  return jwt.sign({ role: user.role }, env.jwtSecret, {
    subject: user.id,
    expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export async function register(input: z.infer<typeof registerSchema>) {
  if (await repo().existsBy({ email: input.email })) throw conflict('Email already registered');
  const passwordHash = await bcrypt.hash(input.password, 10);
  const user = await repo().save(repo().create({ ...input, passwordHash }));
  return { user: publicUser(user), token: signToken(user) };
}

export async function login(input: z.infer<typeof loginSchema>) {
  const user = await repo()
    .createQueryBuilder('u')
    .addSelect('u.passwordHash')
    .where('u.email = :email', { email: input.email })
    .getOne();
  // Same error for unknown email and wrong password, so accounts cannot be enumerated.
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) throw unauthorized('Invalid email or password');
  return { user: publicUser(user), token: signToken(user) };
}

export async function getUser(id: string) {
  return repo().findOneBy({ id });
}
