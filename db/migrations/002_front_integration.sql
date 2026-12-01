create or replace view public.v_pair_ranking as
select
    p.id,
    p.name,
    p.division,
    p.category,
    p.elo,
    p.wins,
    p.losses,
    rank() over (partition by p.division order by p.elo desc, p.wins desc) as division_rank,
    rank() over (order by p.elo desc, p.wins desc) as global_rank,
    p.initials
from public.pairs p
where p.status = 'active';

create or replace view public.v_fixture as
select
    m.id,
    m.tournament_id,
    t.title as tournament_title,
    m.round,
    m.round_order,
    m.bracket_position,
    p1.name as team1,
    p2.name as team2,
    p1.id as team1_id,
    p2.id as team2_id,
    m.score,
    w.name as winner,
    w.id as winner_id,
    m.scheduled_at,
    c.name as court,
    m.venue,
    m.status,
    m.confirmed_by_rival,
    m.elo_delta_pair1,
    m.elo_delta_pair2,
    m.submitted_by
from public.matches m
join public.tournaments t on t.id = m.tournament_id
left join public.pairs p1 on p1.id = m.pair1_id
left join public.pairs p2 on p2.id = m.pair2_id
left join public.pairs w on w.id = m.winner_pair_id
left join public.courts c on c.id = m.court_id;

create or replace view public.v_open_challenges as
select
    c.id,
    p.name as pair,
    p.initials,
    p.elo,
    p.category,
    p.division,
    c.owner,
    c.proposed_date,
    c.proposed_venue,
    c.created_at,
    c.challenger_pair_id
from public.challenges c
join public.pairs p on p.id = c.challenger_pair_id
where c.status = 'open';
