-- ============================================================
-- schema_v19_stories.sql — 2026-12-03
-- 目的：學生自己投稿「大使心得」文章（引導式四題，每題可放一張照片）。
--       投稿 → 後台審核 → 通過後由 GitHub Action 產生靜態文章頁（/blog/<代稱>/）。
--
-- 這份做四件事：
--   1) stories 表：一篇心得一列
--   2) save_my_story()：投稿和修改的唯一入口（狀態由後端決定，前端傳什麼都沒用）
--   3) story-images 圖片空間：只能傳到自己的資料夾，單張上限 1MB、只收 JPEG
--   4) 積分：心得文章上架 +50（改寫 leaderboard() 和 my_score()）
--
-- 資安重點：
--   - 一般使用者沒有 insert／update 權限，寫入只走 security definer 的 save_my_story()。
--     （v17 修過同一種洞：本人能直接 update 就能把自己的 status 改成 live 跳過審核。）
--   - 圖片存的是「路徑」不是網址，而且只收作者自己資料夾底下的路徑，
--     所以文章頁不會被塞進別的網站的圖。
--
-- 冪等：全部 if not exists / create or replace / drop if exists，可重複執行。
-- 前面的 schema（到 v18）都跑過之後才跑這份。
-- ============================================================

-- ---------- 1) 心得文章表 ----------
create table if not exists stories (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references auth.users(id) not null,
  slug          text,            -- 網址代稱（/blog/<slug>/），審核通過時由後台填
  title         text not null,
  author_name   text not null,   -- 文章上顯示的作者名字
  program_id    text references programs(id) on delete set null,  -- 寫的是站上哪個計畫（選填）
  program_name  text not null,   -- 計畫名稱（站上沒有或已下架的計畫也能寫，文章上顯示這個）
  answers       jsonb not null default '{}'::jsonb,  -- { why, tasks, gains, advice }：四題的回答
  images        jsonb not null default '{}'::jsonb,  -- { why: { path, caption }, … }：每題最多一張
  status        text not null default 'pending' check (status in ('pending', 'live', 'rejected')),
  reject_reason text,
  created_at    timestamptz default now(),
  updated_at    timestamptz default now(),
  published_at  timestamptz,
  -- 代稱只能是小寫英數和連字號（跟文章檔名同一套規則）
  constraint stories_slug_format check (slug is null or slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- 上架中的一定要有代稱，不然產不出網址
  constraint stories_live_needs_slug check (status <> 'live' or slug is not null)
);

create unique index if not exists stories_slug_uniq on stories (slug) where slug is not null;
create index if not exists stories_user_idx on stories (user_id);

alter table stories enable row level security;

drop policy if exists story_read         on stories;
drop policy if exists story_admin_update on stories;
drop policy if exists story_admin_delete on stories;
drop policy if exists story_delete_own   on stories;

-- 讀：上架中的大家都能讀（產頁工具用公開金鑰讀）；自己的和管理員看得到全部狀態
create policy story_read on stories for select
  using (status = 'live' or auth.uid() = user_id or is_admin());
-- 審核（通過、退回、下架、填代稱）只有管理員
create policy story_admin_update on stories for update using (is_admin());
create policy story_admin_delete on stories for delete using (is_admin());
-- 本人可以撤回還沒上架的投稿
create policy story_delete_own on stories for delete
  using (auth.uid() = user_id and status <> 'live');
-- 刻意沒有 insert policy，也沒有本人的 update policy：寫入只走下面的 save_my_story()

-- ---------- 2) 投稿／修改的唯一入口 ----------
-- form: { id?, title, author_name, program_id?, program_name,
--         answers: { why, tasks, gains, advice },
--         images:  { why?: { path, caption }, … } }
-- 規則：
--   沒有 id → 新投稿，狀態 pending（同一個人最多 3 篇同時待審）
--   有 id   → 改自己的稿：pending 維持 pending；rejected 轉回 pending 並清掉退回原因；
--             live 不能改（已經審過、頁面也產出來了）
create or replace function save_my_story(form jsonb)
returns uuid as $fn$
declare
  uid    uuid := auth.uid();
  sid    uuid;
  cur    text;
  t      text := btrim(coalesce(form->>'title', ''));
  an     text := btrim(coalesce(form->>'author_name', ''));
  pn     text := btrim(coalesce(form->>'program_name', ''));
  pid    text := nullif(btrim(coalesce(form->>'program_id', '')), '');
  ans    jsonb := '{}'::jsonb;
  imgs   jsonb := '{}'::jsonb;
  k      text;
  v      text;
  img    jsonb;
  p      text;
begin
  if uid is null then
    raise exception '請先登入';
  end if;
  if char_length(t) < 8 or char_length(t) > 40 then
    raise exception '標題要 8 到 40 個字';
  end if;
  if char_length(an) < 1 or char_length(an) > 20 then
    raise exception '作者名字要 1 到 20 個字';
  end if;
  if char_length(pn) < 2 or char_length(pn) > 60 then
    raise exception '請填你參加的計畫名稱（2 到 60 個字）';
  end if;
  -- 計畫編號對不上（被刪了、亂填）就當成沒選，不擋投稿
  if pid is not null and not exists (select 1 from programs where id = pid) then
    pid := null;
  end if;

  foreach k in array array['why', 'tasks', 'gains', 'advice'] loop
    v := btrim(coalesce(form->'answers'->>k, ''));
    -- 四題不限字數（v20 拿掉了每題 40～1500 字、合計 300 字的規定），但每題都要寫。
    -- 20000 是防有人亂灌資料的安全上限，前台不會顯示。
    -- btrim 只會去掉頭尾的空格，整題只有換行或 tab 的也要當成沒寫
    if char_length(v) < 1 or v !~ '\S' then
      raise exception '四題都要寫，有一題還是空的';
    end if;
    if char_length(v) > 20000 then
      raise exception '每一題最多 20000 個字';
    end if;
    ans := ans || jsonb_build_object(k, v);

    img := form->'images'->k;
    if img is not null and jsonb_typeof(img) = 'object' then
      p := coalesce(img->>'path', '');
      -- 只收自己資料夾底下的圖：<自己的 user id>/<檔名>.jpg
      if p !~ ('^' || uid::text || '/[A-Za-z0-9._-]+\.jpg$') then
        raise exception '圖片要重新上傳一次';
      end if;
      imgs := imgs || jsonb_build_object(k, jsonb_build_object(
        'path', p,
        'caption', left(btrim(coalesce(img->>'caption', '')), 60)
      ));
    end if;
  end loop;

  if nullif(btrim(coalesce(form->>'id', '')), '') is null then
    if (select count(*) from stories where user_id = uid and status = 'pending') >= 3 then
      raise exception '你已經有 3 篇心得在審核中，等審核完再投稿';
    end if;
    insert into stories (user_id, title, author_name, program_id, program_name, answers, images)
    values (uid, t, an, pid, pn, ans, imgs)
    returning id into sid;
  else
    -- 編號格式不對就當成找不到，不要讓使用者看到資料庫的英文錯誤
    if form->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception '找不到這篇心得';
    end if;
    sid := (form->>'id')::uuid;
    select status into cur from stories where id = sid and user_id = uid;
    if cur is null then
      raise exception '找不到這篇心得';
    end if;
    if cur = 'live' then
      raise exception '已經上架的心得不能直接修改，想改請聯絡我們';
    end if;
    update stories set
      title = t, author_name = an, program_id = pid, program_name = pn,
      answers = ans, images = imgs,
      status = 'pending', reject_reason = null, updated_at = now()
    where id = sid;
  end if;

  return sid;
end;
$fn$ language plpgsql security definer set search_path = public;

-- ---------- 3) 圖片空間 story-images ----------
-- 公開讀取（文章頁直接用公開網址顯示），單張上限 1MB、只收 JPEG。
-- 前台上傳前會先壓到 500KB 以內，這裡的上限是最後一道防線。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('story-images', 'story-images', true, 1048576, array['image/jpeg'])
on conflict (id) do update set
  public = true, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

drop policy if exists "story_images_own_select"   on storage.objects;
drop policy if exists "story_images_own_insert"   on storage.objects;
drop policy if exists "story_images_own_delete"   on storage.objects;
drop policy if exists "story_images_admin_delete" on storage.objects;

-- 透過 API 查檔案：只看得到自己資料夾的，管理員看得到全部（刪檔時 API 需要先查得到那個檔）。
-- 這條管的是「列出／查詢檔案」，不影響公開網址：公開空間的圖用網址就讀得到。
-- 刻意不開放給所有人：別人沒辦法把整個空間的檔案清單列出來，待審的圖不會被翻到。
create policy "story_images_own_select" on storage.objects for select
  using (
    bucket_id = 'story-images'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

-- 登入者只能傳到「自己的 user id」那個資料夾
create policy "story_images_own_insert" on storage.objects for insert
  with check (
    bucket_id = 'story-images'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
-- 本人可以刪自己的圖（換照片、撤回投稿時）
create policy "story_images_own_delete" on storage.objects for delete
  using (bucket_id = 'story-images' and (storage.foldername(name))[1] = auth.uid()::text);
-- 管理員可以刪任何一張（永久刪除心得時一併清掉）
create policy "story_images_admin_delete" on storage.objects for delete
  using (bucket_id = 'story-images' and public.is_admin());

-- ---------- 4) 積分：心得文章上架 +50 ----------
-- 跟 v10 一樣動態計算，只多一段 stories。回傳欄位沒變，可以直接 create or replace。
create or replace function leaderboard(limit_n int default 10)
returns table(
  user_id uuid, score bigint,
  nickname text, avatar_url text,
  profile_id uuid, school text, badges text[]
) as $$
  with src as (
    -- 短評／面試經驗：每人每計畫算一篇 × 20
    select user_id, count(distinct program_id) * 20 as pts, min(created_at) as first_at
      from reviews where status = 'live' group by user_id
    union all
    -- 計畫情報被採用 × 10
    select user_id, count(*) * 10, min(created_at)
      from program_notes where status = 'accepted' group by user_id
    union all
    -- 提報計畫且上架 × 30（登入者投稿）
    select submitted_by, count(*) * 30, min(created_at)
      from programs where status = 'live' and submitted_by is not null group by submitted_by
    union all
    -- 建名片通過 +10（每人一張 live 名片）
    select user_id, 10, min(created_at)
      from profiles where status = 'live' group by user_id
    union all
    -- 發起活動通過 × 15
    select host_user_id, count(*) * 15, min(created_at)
      from events where status = 'live' group by host_user_id
    union all
    -- 大使心得文章上架 × 50
    select user_id, count(*) * 50, min(created_at)
      from stories where status = 'live' group by user_id
  ),
  scores as (
    select user_id, sum(pts) as score, min(first_at) as first_at
      from src group by user_id
  )
  select s.user_id, s.score,
    coalesce(a.nickname, p.nickname, '大使') as nickname,
    coalesce(a.avatar_url, p.avatar_url) as avatar_url,
    p.id as profile_id, p.school, p.badges
  from scores s
  left join accounts a on a.user_id = s.user_id
  left join profiles p on p.user_id = s.user_id and p.status = 'live'
  where s.score > 0
  order by s.score desc, s.first_at asc
  limit greatest(1, least(limit_n, 100));
$$ language sql stable security definer;

create or replace function my_score() returns json as $$
  select json_build_object(
    'reviews',  r.n, 'notes', nt.n, 'programs', pg.n, 'profile', pf.n, 'events', ev.n, 'stories', st.n,
    'score', r.n * 20 + nt.n * 10 + pg.n * 30 + pf.n * 10 + ev.n * 15 + st.n * 50
  )
  from
    (select count(distinct program_id) n from reviews where status='live' and user_id = auth.uid()) r,
    (select count(*) n from program_notes where status='accepted' and user_id = auth.uid()) nt,
    (select count(*) n from programs where status='live' and submitted_by = auth.uid()) pg,
    (select count(*) n from profiles where status='live' and user_id = auth.uid()) pf,
    (select count(*) n from events where status='live' and host_user_id = auth.uid()) ev,
    (select count(*) n from stories where status='live' and user_id = auth.uid()) st;
$$ language sql stable security definer;
