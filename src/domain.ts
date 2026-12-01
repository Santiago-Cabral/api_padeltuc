export type Division = 'Caballeros' | 'Damas' | 'Mixto';
export type Category = '1ª' | '2ª' | '3ª' | '4ª' | '5ª' | '6ª' | '7ª';
export type RoundName = 'Octavos' | 'Cuartos' | 'Semis' | 'Final';

export interface UserDto {
    id: string;
    name: string;
    initials: string;
    email: string;
    role: string;
    elo: number;
    category: Category;
    division: Division;
    club: string | null;
}

export interface PairDto {
    id: string;
    name: string;
    initials: [string, string];
    elo: number;
    wins: number;
    losses: number;
    categoryShort: string;
    division: Division;
    category: Category;
    actionLabel?: string;
    alreadyPlayed?: boolean;
}

export interface ProfileDto {
    id: string;
    name: string;
    initials: string;
    elo: number;
    category: Category;
    division: Division;
}

export interface ChallengeDto {
    id: string;
    pair: string;
    initials: [string, string];
    elo: number;
    category: string;
    challengerPairId?: string;
    owner: 'rival' | 'me';
}

export interface RegisteredPairDto {
    pos: number;
    pair: string;
    pairId?: string;
    payment: 'paid' | 'pending';
}

export interface TournamentDto {
    id: string;
    title: string;
    badges: string[];
    subtitle: string;
    pairsRegistered: number;
    pairsCapacity: number;
    pricePerPairArs: number;
    championEloBonus: number;
    registeredPairs: RegisteredPairDto[];
    registeredPairIds: string[];
}

export interface FixtureMatchDto {
    id: string;
    teams: [string, string];
    scores: Record<string, number[]> | null;
    schedule: string;
    winner?: string;
    highlight?: string;
    isMine?: boolean;
    canConfirm?: boolean;
    status?: string;
    confirmedByRival: boolean;
}

export interface NotificationDto {
    id: string;
    type: string;
    title: string;
    body: string;
    read: boolean;
    createdAt: string;
    data: unknown;
}

export interface NextMatchDto {
    opponent: string;
    initials: [string, string];
    weekday: string;
    day: number;
    time: string;
    court: string;
    venue: string;
    status: string;
}

export const ROUNDS: RoundName[] = ['Octavos', 'Cuartos', 'Semis', 'Final'];

function divisionShort(division: Division): string {
    if (division === 'Damas') return 'Dam.';
    if (division === 'Mixto') return 'Mix.';
    return 'Cab.';
}

export function mapUser(row: Record<string, any>): UserDto {
    return {
        id: row.id,
        name: row.full_name,
        initials: row.initials,
        email: row.email,
        role: row.role,
        elo: row.elo,
        category: row.category,
        division: row.division,
        club: row.club ?? null,
    };
}

export function mapPair(row: Record<string, any>): PairDto {
    const initials = Array.isArray(row.initials) ? row.initials : [];
    return {
        id: row.id,
        name: row.name,
        initials: [String(initials[0] ?? ''), String(initials[1] ?? '')],
        elo: row.elo,
        wins: row.wins,
        losses: row.losses,
        categoryShort: `${divisionShort(row.division)} ${row.category}`,
        division: row.division,
        category: row.category,
    };
}

export function mapProfile(row: Record<string, any>): ProfileDto {
    return {
        id: row.id,
        name: row.name ?? row.full_name ?? '',
        initials: row.initials ?? '',
        elo: Number(row.elo ?? 1000),
        category: row.category,
        division: row.division,
    };
}

export function mapChallenge(row: Record<string, any>, myPairId?: string | null): ChallengeDto {
    const initials = Array.isArray(row.initials) ? row.initials : [];
    const challengerPairId = row.challenger_pair_id ?? undefined;
    return {
        id: row.id,
        pair: row.pair,
        initials: [String(initials[0] ?? ''), String(initials[1] ?? '')],
        elo: row.elo,
        category: `${row.division} ${row.category}`,
        challengerPairId,
        owner: myPairId
            ? challengerPairId === myPairId
                ? 'me'
                : 'rival'
            : row.owner,
    };
}

export function mapTournament(
    row: Record<string, any>,
    registeredPairs: RegisteredPairDto[] = [],
): TournamentDto {
    return {
        id: row.id,
        title: row.title || row.name,
        badges: Array.isArray(row.badges) ? row.badges : [],
        subtitle: row.subtitle || row.description || '',
        pairsRegistered: Number(row.pairs_registered ?? registeredPairs.length),
        pairsCapacity: Number(row.max_pairs ?? 0),
        pricePerPairArs: Number(row.price_per_pair_ars ?? 0),
        championEloBonus: Number(row.champion_elo_bonus ?? 0),
        registeredPairs,
        registeredPairIds: registeredPairs
            .map((pair) => pair.pairId)
            .filter((pairId): pairId is string => Boolean(pairId)),
    };
}

export function mapFixtureMatch(
    row: Record<string, any>,
    myPairId?: string | null,
    userId?: string | null,
): FixtureMatchDto {
    let schedule = 'Sin fecha · a coordinar';
    if (row.scheduled_at) {
        const date = new Date(row.scheduled_at);
        const pad = (value: number) => String(value).padStart(2, '0');
        const parts = [
            `${date.getDate()}/${date.getMonth() + 1}`,
            `${pad(date.getHours())}:${pad(date.getMinutes())}`,
            row.court,
            row.venue,
        ].filter(Boolean);
        schedule = parts.join(' · ');
    } else if (row.venue) {
        schedule = row.venue;
    }

    const isMine = Boolean(myPairId && [row.team1_id, row.team2_id].includes(myPairId));

    return {
        id: row.id,
        teams: [row.team1 ?? 'Por definir', row.team2 ?? 'Por definir'],
        scores: row.score ?? null,
        schedule,
        winner: row.winner ?? undefined,
        highlight: isMine ? 'Tu pareja' : undefined,
        isMine,
        canConfirm: Boolean(
            isMine && userId && row.submitted_by && row.submitted_by !== userId && row.score && !row.confirmed_by_rival,
        ),
        status: row.status ?? undefined,
        confirmedByRival: Boolean(row.confirmed_by_rival),
    };
}

export function buildFixture(
    rows: Record<string, any>[],
    myPairId?: string | null,
    userId?: string | null,
): Record<RoundName, FixtureMatchDto[]> {
    const fixture = {} as Record<RoundName, FixtureMatchDto[]>;
    for (const round of ROUNDS) {
        fixture[round] = [];
    }

    for (const row of rows) {
        const round = (ROUNDS.includes(row.round) ? row.round : ROUNDS[0]) as RoundName;
        fixture[round].push(mapFixtureMatch(row, myPairId, userId));
    }

    return fixture;
}

export function mapNotification(row: Record<string, any>): NotificationDto {
    return {
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        read: Boolean(row.read),
        createdAt: new Date(row.created_at).toISOString(),
        data: row.data ?? null,
    };
}

export function mapNextMatch(row: Record<string, any> | undefined): NextMatchDto | null {
    if (!row) {
        return null;
    }

    const date = row.scheduled_at ? new Date(row.scheduled_at) : null;
    const initials = Array.isArray(row.opponent_initials) ? row.opponent_initials : [];
    const weekdays = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];

    return {
        opponent: row.opponent ?? 'Por definir',
        initials: [String(initials[0] ?? ''), String(initials[1] ?? '')],
        weekday: date ? weekdays[date.getDay()] : '',
        day: date ? date.getDate() : 0,
        time: date ? `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` : '',
        court: row.court ?? '',
        venue: row.venue ?? '',
        status: row.status ?? 'Confirmado',
    };
}
