-- ============================================================
-- schema_v20_story_no_word_limit.sql — 2026-12-05
-- 目的：大使心得投稿拿掉字數的上下限。
--
-- 之前：每題至少 40 個字、最多 1500 個字，四題合計至少 300 個字。
-- 之後：四題不限字數，只要求每題都要寫（不能空白）。
--       每題留一個 20000 字的安全上限，防有人亂灌資料，前台不會顯示。
-- 沒有動的：標題 8～40 字、作者名字 1～20 字、計畫名稱 2～60 字、照片說明 60 字。
--
-- 這份只重新定義 save_my_story() 一個函式，不動資料表、不動權限、不動既有的文章。
-- 函式內容跟 schema_v19_stories.sql 裡的一模一樣（測試會擋不一致）：
--   - 已經在跑的站：只要跑這一份。
--   - 全新安裝：照順序跑到 v19 就已經是新規則，再跑這份也不會有事。
--
-- 冪等：create or replace，可重複執行。
-- 前台要一起改：data.js 的 STORY_RULES（answerMin: 1、answerMax: 20000、沒有 totalMin）。
-- ============================================================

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
