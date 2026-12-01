import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, requireAuth } from '../middleware';
import { withDb } from '../db';
import { fail } from '../errors';
import {
    ROUNDS,
    buildFixture,
    mapChallenge,
    mapNextMatch,
    mapNotification,
    mapPair,
    mapProfile,
    mapTournament,
    mapUser,
    type RegisteredPairDto,
} from '../domain';

export const apiRouter = Router();

const uuidLike = z.string().regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    'Debe ser un UUID válido',
);
const idSchema = uuidLike;

const challengeSchema = z.object({
    challengedPairId: uuidLike.optional(),
    proposedDate: z.string().datetime().optional(),
    venue: z.string().trim().min(1).max(160).optional(),
    message: z.string().trim().min(1).max(500).optional(),
});

const registrationSchema = z.object({
    pairId: uuidLike,
});

const resultSchema = z.object({
    scores: z.record(z.string(), z.array(z.number().int().min(0))),
    winnerPairId: uuidLike,
});

const confirmSchema = z.object({
    accept: z.boolean(),
    disputeReason: z.string().trim().min(1).max(300).optional(),
});

const createPairSchema = z.object({
    partnerId: uuidLike,
    division: z.enum(['Caballeros', 'Damas', 'Mixto']).optional(),
    category: z.enum(['1ª', '2ª', '3ª', '4ª', '5ª', '6ª', '7ª']).optional(),
});

async function findMyPairId(client: any, userId: string): Promise<string | null> {
    const result = await client.query(
        `select id from public.pairs
          where status = 'active' and (player1_id = $1 or player2_id = $1)
          order by created_at desc limit 1`,
        [userId],
    );
    return result.rows[0]?.id ?? null;
}

async function requirePairMember(client: any, userId: string, pairId: string): Promise<void> {
    const result = await client.query(
        `select 1 from public.pairs
          where id = $1 and status = 'active' and (player1_id = $2 or player2_id = $2)`,
        [pairId, userId],
    );
    if (result.rowCount === 0) {
        fail(403, 'No sos integrante de esa pareja', 'forbidden');
    }
}

function categoryRank(category: string): number {
    const ranks: Record<string, number> = {
        '7ª': 0,
        '6ª': 1,
        '5ª': 2,
        '4ª': 3,
        '3ª': 4,
        '2ª': 5,
        '1ª': 6,
    };
    return ranks[category] ?? 99;
}

async function registeredPairs(client: any, tournamentId: string): Promise<RegisteredPairDto[]> {
    const result = await client.query(
        `select pos, pair, payment
           from public.v_tournament_registrations
          where tournament_id = $1
          order by pos nulls last`,
        [tournamentId],
    );
    return result.rows.map((row: Record<string, any>) => ({
        pos: Number(row.pos),
        pair: row.pair,
        pairId: row.pair_id,
        payment: row.payment,
    }));
}

async function tournamentDetail(client: any, tournamentId: string) {
    const result = await client.query(
        `select t.*, count(r.id)::integer as pairs_registered
           from public.tournaments t
           left join public.tournament_registrations r on r.tournament_id = t.id
          where t.id = $1
          group by t.id`,
        [tournamentId],
    );
    const row = result.rows[0];
    if (!row) {
        fail(404, 'Torneo no encontrado', 'not_found');
    }
    return mapTournament(row, await registeredPairs(client, tournamentId));
}

apiRouter.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
        const result = await withDb(req.user!.id, async (client) => {
            const profile = await client.query(
                `select id, username, full_name, initials, avatar_url, email, role, elo, category, division, club
                   from public.profiles where id = $1`,
                [req.user!.id],
            );
            if (profile.rowCount === 0) {
                fail(404, 'Perfil no encontrado', 'not_found');
            }

            const pairResult = await client.query(
                `select p.*,
                        p1.full_name as player1_name, p1.initials as player1_initials, p1.elo as player1_elo, p1.category as player1_category, p1.division as player1_division,
                        p2.full_name as player2_name, p2.initials as player2_initials, p2.elo as player2_elo, p2.category as player2_category, p2.division as player2_division
                   from public.pairs p
                   join public.profiles p1 on p1.id = p.player1_id
                   join public.profiles p2 on p2.id = p.player2_id
                  where p.status = 'active' and (p.player1_id = $1 or p.player2_id = $1)
                  order by p.created_at desc limit 1`,
                [req.user!.id],
            );

            let pair = null;
            let partner = null;
            const pairRow = pairResult.rows[0];
            if (pairRow) {
                pair = mapPair(pairRow);
                const isPlayer1 = pairRow.player1_id === req.user!.id;
                partner = {
                    name: isPlayer1 ? pairRow.player2_name : pairRow.player1_name,
                    initials: isPlayer1 ? pairRow.player2_initials?.[0] ?? '' : pairRow.player1_initials?.[0] ?? '',
                    elo: isPlayer1 ? pairRow.player2_elo : pairRow.player1_elo,
                    category: isPlayer1 ? pairRow.player2_category : pairRow.player1_category,
                    division: isPlayer1 ? pairRow.player2_division : pairRow.player1_division,
                };
            }

            const unread = await client.query(
                'select unread_count from public.v_notification_counts where user_id = $1',
                [req.user!.id],
            );

            const next = await client.query(
                `with mp as (
                    select id from public.pairs
                     where status = 'active' and (player1_id = $1 or player2_id = $1)
                     order by created_at desc limit 1
                 )
                 select case when m.pair1_id = mp.id then p2.name else p1.name end as opponent,
                        case when m.pair1_id = mp.id then p2.initials else p1.initials end as opponent_initials,
                        m.scheduled_at, c.name as court, m.venue, m.status
                   from public.matches m
                   join mp on mp.id in (m.pair1_id, m.pair2_id)
                   left join public.pairs p1 on p1.id = m.pair1_id
                   left join public.pairs p2 on p2.id = m.pair2_id
                   left join public.courts c on c.id = m.court_id
                  where m.status in ('confirmed', 'in_progress') and m.scheduled_at >= now()
                  order by m.scheduled_at asc limit 1`,
                [req.user!.id],
            );

            return {
                user: mapUser(profile.rows[0]),
                pair,
                partner,
                notificationCount: Number(unread.rows[0]?.unread_count ?? 0),
                nextMatch: mapNextMatch(next.rows[0]),
            };
        });

        res.status(200).json(result);
    }),
);

apiRouter.get(
    '/profiles',
    requireAuth,
    asyncHandler(async (req, res) => {
        const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `select id, coalesce(nullif(full_name, ''), username) as name, initials, elo, category, division
                   from public.profiles
                  where id <> $1
                    and ($2 = '' or full_name ilike '%' || $2 || '%' or username ilike '%' || $2 || '%')
                  order by full_name asc limit 50`,
                [req.user!.id, search],
            );
            return found.rows.map(mapProfile);
        });
        res.status(200).json(result);
    }),
);

apiRouter.post(
    '/pairs',
    requireAuth,
    asyncHandler(async (req, res) => {
        const input = createPairSchema.parse(req.body);
        const result = await withDb(req.user!.id, async (client) => {
            if (input.partnerId === req.user!.id) {
                fail(400, 'Elegí otro jugador como compañero', 'invalid_partner');
            }

            const existing = await findMyPairId(client, req.user!.id);
            if (existing) {
                fail(409, 'Ya tenés una pareja activa', 'pair_exists');
            }

            const me = await client.query(
                'select id, category, division from public.profiles where id = $1',
                [req.user!.id],
            );
            const partner = await client.query(
                'select id, category, division from public.profiles where id = $1',
                [input.partnerId],
            );
            if (me.rowCount === 0 || partner.rowCount === 0) {
                fail(404, 'Jugador no encontrado', 'not_found');
            }

            const meRow = me.rows[0];
            const partnerRow = partner.rows[0];
            const division = input.division ?? meRow.division;
            const category = input.category ??
                (categoryRank(meRow.category) <= categoryRank(partnerRow.category)
                    ? meRow.category
                    : partnerRow.category);

            const created = await client.query(
                `insert into public.pairs (name, initials, player1_id, player2_id, division, category, created_by)
                 values ('', '{}', $1, $2, $3, $4, $1)
                 returning id`,
                [req.user!.id, input.partnerId, division, category],
            );

            const found = await client.query(
                'select * from public.v_pair_ranking where id = $1',
                [created.rows[0].id],
            );
            return mapPair(found.rows[0]);
        });
        res.status(201).json(result);
    }),
);

apiRouter.get(
    '/ranking',
    requireAuth,
    asyncHandler(async (req, res) => {
        const division = typeof req.query.division === 'string' ? req.query.division : null;
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `select * from public.v_pair_ranking
                  where ($1::text is null or division = $1)
                  order by elo desc, wins desc`,
                [division],
            );
            return found.rows.map(mapPair);
        });
        res.status(200).json(result);
    }),
);

apiRouter.get(
    '/pairs',
    requireAuth,
    asyncHandler(async (req, res) => {
        const division = typeof req.query.division === 'string' ? req.query.division : null;
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `select * from public.v_pair_ranking
                  where ($1::text is null or division = $1)
                  order by elo desc, wins desc`,
                [division],
            );
            return found.rows.map(mapPair);
        });
        res.status(200).json(result);
    }),
);

apiRouter.get(
    '/challenges/open',
    requireAuth,
    asyncHandler(async (req, res) => {
        const result = await withDb(req.user!.id, async (client) => {
            const myPairId = await findMyPairId(client, req.user!.id);
            const found = await client.query(
                'select * from public.v_open_challenges order by created_at desc',
            );
            return found.rows.map((row: Record<string, any>) => mapChallenge(row, myPairId));
        });
        res.status(200).json(result);
    }),
);

apiRouter.post(
    '/challenges',
    requireAuth,
    asyncHandler(async (req, res) => {
        const input = challengeSchema.parse(req.body);
        const result = await withDb(req.user!.id, async (client) => {
            const myPairId = await findMyPairId(client, req.user!.id);
            if (!myPairId) {
                fail(403, 'No tenés una pareja activa', 'forbidden');
            }

            const found = await client.query(
                `insert into public.challenges (
                    challenger_pair_id, challenged_pair_id, status, owner,
                    proposed_date, proposed_venue, message, created_by
                 )
                 values ($1, $2, $3, 'me', $4, $5, $6, $7)
                 returning id`,
                [
                    myPairId,
                    input.challengedPairId ?? null,
                    input.challengedPairId ? 'pending' : 'open',
                    input.proposedDate ?? null,
                    input.venue ?? null,
                    input.message ?? null,
                    req.user!.id,
                ],
            );
            return found.rows[0];
        });
        res.status(201).json(result);
    }),
);

apiRouter.post(
    '/challenges/:id/accept',
    requireAuth,
    asyncHandler(async (req, res) => {
        const challengeId = idSchema.parse(req.params.id);
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `select c.*, p1.name as challenger_name, p2.name as challenged_name
                   from public.challenges c
                   join public.pairs p1 on p1.id = c.challenger_pair_id
                   left join public.pairs p2 on p2.id = c.challenged_pair_id
                  where c.id = $1 and c.status in ('open', 'pending')`,
                [challengeId],
            );
            const challenge = found.rows[0];
            if (!challenge) {
                fail(404, 'Desafío no encontrado o ya respondido', 'not_found');
            }
            const myPairId = await findMyPairId(client, req.user!.id);
            if (!myPairId) {
                fail(403, 'No tenés una pareja activa', 'forbidden');
            }
            if (challenge.challenger_pair_id === myPairId) {
                fail(400, 'No podés aceptar tu propio desafío', 'invalid_challenge');
            }

            let challengedPairId = challenge.challenged_pair_id as string | null;
            if (challengedPairId) {
                await requirePairMember(client, req.user!.id, challengedPairId);
            } else {
                challengedPairId = myPairId;
            }

            const match = await client.query(
                `insert into public.matches (
                    type, status, pair1_id, pair2_id, venue, scheduled_at, created_by, elo_delta_pair1, elo_delta_pair2
                 )
                 values ('challenge', 'confirmed', $1, $2, $3, coalesce($4::timestamptz, now() + interval '1 day'), $5, null, null)
                 returning id, scheduled_at`,
                [
                    challenge.challenger_pair_id,
                    challengedPairId,
                    challenge.proposed_venue,
                    challenge.proposed_date,
                    req.user!.id,
                ],
            );

            await client.query(
                `update public.challenges
                    set status = 'accepted', challenged_pair_id = $3, match_id = $2
                  where id = $1`,
                [challengeId, match.rows[0].id, challengedPairId],
            );

            const challenged = await client.query(
                'select name from public.pairs where id = $1',
                [challengedPairId],
            );

            return {
                id: match.rows[0].id,
                scheduledAt: match.rows[0].scheduled_at,
                challenger: challenge.challenger_name,
                challenged: challenged.rows[0]?.name ?? null,
            };
        });
        res.status(201).json(result);
    }),
);

apiRouter.get(
    '/tournaments',
    requireAuth,
    asyncHandler(async (req, res) => {
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `select t.*, count(r.id)::integer as pairs_registered
                   from public.tournaments t
                   left join public.tournament_registrations r on r.tournament_id = t.id
                  group by t.id
                  order by t.created_at desc`,
            );
            return found.rows.map((row: Record<string, any>) => mapTournament(row));
        });
        res.status(200).json(result);
    }),
);

apiRouter.get(
    '/tournaments/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
        const tournamentId = idSchema.parse(req.params.id);
        const result = await withDb(req.user!.id, (client) => tournamentDetail(client, tournamentId));
        res.status(200).json(result);
    }),
);

apiRouter.post(
    '/tournaments/:id/register',
    requireAuth,
    asyncHandler(async (req, res) => {
        const tournamentId = idSchema.parse(req.params.id);
        const input = registrationSchema.parse(req.body);
        const result = await withDb(req.user!.id, async (client) => {
            await requirePairMember(client, req.user!.id, input.pairId);
            await client.query(
                `insert into public.tournament_registrations (tournament_id, pair_id, payment_status)
                 values ($1, $2, 'pending')`,
                [tournamentId, input.pairId],
            );
            return tournamentDetail(client, tournamentId);
        });
        res.status(201).json(result);
    }),
);

apiRouter.get(
    '/tournaments/:id/fixture',
    requireAuth,
    asyncHandler(async (req, res) => {
        const tournamentId = idSchema.parse(req.params.id);
        const result = await withDb(req.user!.id, async (client) => {
            const myPairId = await findMyPairId(client, req.user!.id);
            const found = await client.query(
                `select * from public.v_fixture
                  where tournament_id = $1
                  order by round_order nulls last, bracket_position nulls last`,
                [tournamentId],
            );
            return { rounds: ROUNDS, fixture: buildFixture(found.rows, myPairId, req.user!.id) };
        });
        res.status(200).json(result);
    }),
);

apiRouter.post(
    '/matches/:id/result',
    requireAuth,
    asyncHandler(async (req, res) => {
        const matchId = idSchema.parse(req.params.id);
        const input = resultSchema.parse(req.body);
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                'select pair1_id, pair2_id from public.matches where id = $1',
                [matchId],
            );
            const match = found.rows[0];
            if (!match) {
                fail(404, 'Partido no encontrado', 'not_found');
            }
            if (
                input.winnerPairId !== match.pair1_id &&
                input.winnerPairId !== match.pair2_id
            ) {
                fail(400, 'El ganador debe ser una de las parejas del partido', 'invalid_winner');
            }
            const myPairId = await findMyPairId(client, req.user!.id);
            if (!myPairId || ![match.pair1_id, match.pair2_id].includes(myPairId)) {
                fail(403, 'No sos integrante de ese partido', 'forbidden');
            }

            const updated = await client.query(
                `update public.matches
                    set score = $2::jsonb,
                        winner_pair_id = $3,
                        submitted_by = $4,
                        submitted_at = now(),
                        status = 'confirmed'
                  where id = $1
                  returning id, status, score, winner_pair_id`,
                [matchId, JSON.stringify(input.scores), input.winnerPairId, req.user!.id],
            );
            return updated.rows[0];
        });
        res.status(200).json(result);
    }),
);

apiRouter.post(
    '/matches/:id/confirm',
    requireAuth,
    asyncHandler(async (req, res) => {
        const matchId = idSchema.parse(req.params.id);
        const input = confirmSchema.parse(req.body);
        if (!input.accept && !input.disputeReason) {
            fail(400, 'Para disputar el resultado indicá un motivo', 'dispute_reason_required');
        }

        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `select m.pair1_id, m.pair2_id, m.submitted_by, m.status, m.confirmed_by_rival, m.score,
                        p1.player1_id as p1_player1, p1.player2_id as p1_player2,
                        p2.player1_id as p2_player1, p2.player2_id as p2_player2
                   from public.matches m
                   left join public.pairs p1 on p1.id = m.pair1_id
                   left join public.pairs p2 on p2.id = m.pair2_id
                  where m.id = $1`,
                [matchId],
            );
            const match = found.rows[0];
            if (!match) {
                fail(404, 'Partido no encontrado', 'not_found');
            }

            const inPair1 = [match.p1_player1, match.p1_player2].includes(req.user!.id);
            const inPair2 = [match.p2_player1, match.p2_player2].includes(req.user!.id);
            if (!inPair1 && !inPair2) {
                fail(403, 'No sos integrante de ese partido', 'forbidden');
            }

            const submittedInPair1 = [match.p1_player1, match.p1_player2].includes(match.submitted_by);
            const submittedInPair2 = [match.p2_player1, match.p2_player2].includes(match.submitted_by);
            if (!submittedInPair1 && !submittedInPair2) {
                fail(409, 'El partido todavía no tiene un resultado cargado', 'result_not_submitted');
            }
            if ((inPair1 && submittedInPair1) || (inPair2 && submittedInPair2)) {
                fail(403, 'No podés confirmar el resultado que cargó tu pareja', 'forbidden');
            }
            if (match.confirmed_by_rival || match.status === 'completed') {
                fail(409, 'El resultado ya fue confirmado', 'already_confirmed');
            }
            if (input.accept && !match.score) {
                fail(409, 'El partido todavía no tiene un resultado cargado', 'result_not_submitted');
            }

            const updated = await client.query(
                `update public.matches
                    set confirmed_by_rival = case when $2 then true else confirmed_by_rival end,
                        confirmed_by = case when $2 then $3 else confirmed_by end,
                        confirmed_at = case when $2 then now() else confirmed_at end,
                        disputed_by = case when $2 then null else $3 end,
                        dispute_reason = case when $2 then null else $4 end
                  where id = $1
                  returning id, status, confirmed_by_rival, dispute_reason`,
                [matchId, input.accept, req.user!.id, input.disputeReason ?? null],
            );
            return {
                ...updated.rows[0],
                confirmedByRival: updated.rows[0].confirmed_by_rival,
            };
        });
        res.status(200).json(result);
    }),
);

apiRouter.get(
    '/notifications',
    requireAuth,
    asyncHandler(async (req, res) => {
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `select * from public.notifications
                  where user_id = $1
                  order by created_at desc limit 50`,
                [req.user!.id],
            );
            return found.rows.map(mapNotification);
        });
        res.status(200).json(result);
    }),
);

apiRouter.patch(
    '/notifications/:id/read',
    requireAuth,
    asyncHandler(async (req, res) => {
        const notificationId = idSchema.parse(req.params.id);
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `update public.notifications
                    set read = true, read_at = coalesce(read_at, now())
                  where id = $1 and user_id = $2
                  returning id, read, read_at`,
                [notificationId, req.user!.id],
            );
            if (found.rowCount === 0) {
                fail(404, 'Notificación no encontrada', 'not_found');
            }
            return found.rows[0];
        });
        res.status(200).json(result);
    }),
);
