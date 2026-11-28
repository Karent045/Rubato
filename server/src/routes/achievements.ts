import type { FastifyInstance } from 'fastify';
import { q, one } from '../db/index.js';
import { requireUser, uid } from '../lib/auth.js';
import { notFound } from '../lib/errors.js';
import { achievementsOf, streakOf } from '../lib/achievements.js';

export default async function achievementRoutes(app: FastifyInstance) {
  app.get('/api/me/achievements', { preHandler: requireUser }, async (req) => achievementsOf(uid(req)));
  app.get('/api/me/streak', { preHandler: requireUser }, async (req) => streakOf(uid(req)));
  app.post('/api/me/achievements/seen', { preHandler: requireUser }, async (req) => {
    await q('UPDATE user_achievements SET seen=true WHERE user_id=$1 AND NOT seen', [uid(req)]);
    return { ok: true };
  });
  // badges on a public profile
  app.get('/api/users/:id/achievements', { preHandler: requireUser }, async (req) => {
    const id = Number((req.params as any).id);
    const u = await one<{ privacy: any; is_banned: boolean }>('SELECT privacy, is_banned FROM users WHERE id=$1', [id]);
    if (!u || u.is_banned || (u.privacy?.profile_public === false && id !== uid(req))) throw notFound('Профиль скрыт');
    const a = await achievementsOf(id);
    return { streak: { current: a.streak.current, best: a.streak.best }, items: a.items.filter((i) => i.unlocked).map(({ new: _n, ...i }) => i), unlocked: a.unlocked, total: a.total };
  });
}
