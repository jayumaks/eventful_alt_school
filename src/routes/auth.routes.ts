import { Router } from 'express';
import { authenticate, me } from '../middleware/auth';
import { authLimiter } from '../middleware/rateLimit';
import * as auth from '../services/auth.service';
import { notFound } from '../utils/errors';

export const authRouter = Router();

authRouter.post('/register', authLimiter, async (req, res) => {
  const result = await auth.register(auth.registerSchema.parse(req.body));
  res.status(201).json(result);
});

authRouter.post('/login', authLimiter, async (req, res) => {
  res.json(await auth.login(auth.loginSchema.parse(req.body)));
});

authRouter.get('/me', authenticate, async (req, res) => {
  const user = await auth.getUser(me(req).id);
  if (!user) throw notFound('User not found');
  res.json({ user: auth.publicUser(user) });
});
