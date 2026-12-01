// Pinned: unpinned resolved to web-push 4.0.0 (Nov 2026) on the 2026-11-30
// redeploy and the function failed to boot (BOOT_ERROR). 3.6.7 is the version
// the function ran on before.
import webpush from 'npm:web-push@3.6.7';
// Pinned like web-push above; same version as the app and get-calendar-feed.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const CARE_VERB: Record<string, string> = {
  water:     'watered',
  refill:    'refilled',
  fertilize: 'fertilized',
  check:     'checked',
  repot:     'repotted',
  prune:     'pruned',
  pest:      'checked pests on',
  rotate:    'rotated',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return new Response('method not allowed', { status: 405, headers: CORS_HEADERS });
  }

  let input: Record<string, unknown>;
  try {
    input = await req.json();
  } catch {
    return new Response('invalid JSON', { status: 400, headers: CORS_HEADERS });
  }
  const {
    event_type = 'task_done',
    plant_name,
    task_name,
    task_type,
    recipient_member_id,
    household_id,
  } = input as Record<string, string | undefined>;

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // 0. Security review 2026-12-01: only a signed-in member of the household may
  //    send to it. The caller's own member row — not the request body — decides
  //    the actor, so nobody can send in someone else's name. (The app sends the
  //    user's token via supabase.functions.invoke; the bare anon key is refused.)
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const { data: caller } = token ? await supabase.auth.getUser(token) : { data: null };
  if (!caller?.user) {
    return new Response('sign-in required', { status: 401, headers: CORS_HEADERS });
  }
  if (typeof household_id !== 'string' || !household_id) {
    return new Response('household_id required', { status: 400, headers: CORS_HEADERS });
  }
  const { data: actor } = await supabase
    .from('household_members')
    .select('id, display_name')
    .eq('household_id', household_id)
    .eq('user_id', caller.user.id)
    .is('deleted_at', null)
    .maybeSingle();
  if (!actor) {
    return new Response('not a member of this household', { status: 403, headers: CORS_HEADERS });
  }
  const actor_member_id = actor.id;
  const actor_name = actor.display_name;

  // 1. Resolve recipient household_member ids per event type. Exclusion and
  //    matching are keyed on household_member_id (not display_name) so members
  //    who share a name are handled correctly (#357).
  let recipientIds: string[];

  if (event_type === 'task_reassigned') {
    // Reassignment notifies ONLY the new owner — not a broadcast — and only
    // if that owner is an active member of the same household.
    const { data: recipient } = recipient_member_id
      ? await supabase
          .from('household_members')
          .select('id')
          .eq('id', recipient_member_id)
          .eq('household_id', household_id)
          .is('deleted_at', null)
          .maybeSingle()
      : { data: null };
    recipientIds = recipient ? [recipient.id] : [];
  } else {
    // task_done + note_added: broadcast to all household members except the actor.
    const { data: members, error: membersError } = await supabase
      .from('household_members')
      .select('id')
      .eq('household_id', household_id)
      .is('deleted_at', null)
      .neq('id', actor_member_id);

    if (membersError) console.error('notify-care-log: members fetch error:', membersError);
    recipientIds = (members ?? []).map((m) => m.id);
  }

  if (!recipientIds.length) return new Response('ok', { headers: CORS_HEADERS });

  // 2. Fetch push subscriptions for those members
  const { data: subscriptions, error: subsError } = await supabase
    .from('push_subscriptions')
    .select('id, subscription')
    .in('household_member_id', recipientIds);

  if (subsError) console.error('notify-care-log: subscriptions fetch error:', subsError);
  if (!subscriptions?.length) return new Response('ok', { headers: CORS_HEADERS });

  // 3. Configure VAPID
  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT')!,
    Deno.env.get('VAPID_PUBLIC_KEY')!,
    Deno.env.get('VAPID_PRIVATE_KEY')!,
  );

  // 4. Build notification body per event type
  let body: string;
  if (event_type === 'note_added') {
    body = `${actor_name} added a note on ${plant_name}`;
  } else if (event_type === 'task_reassigned') {
    body = `You've been assigned ${task_name} for ${plant_name}`;
  } else {
    const verb = CARE_VERB[task_type];
    body = verb
      ? `${actor_name} ${verb} ${plant_name}`
      : `${actor_name} · ${task_name} — ${plant_name}`;
  }

  const payload = JSON.stringify({
    title: 'Plant Care',
    body,
    icon: '/icons/plant-care-icon-192.png',
    // B9: tapping the notification opens the household it came from. The service
    // worker opens `url` when the app is closed, and posts household_id to an
    // open window otherwise.
    url: household_id ? `/?household=${encodeURIComponent(household_id)}` : '/',
    household_id: household_id ?? null,
  });

  // 5. Send to all subscriptions; allSettled so one failure doesn't abort others
  const results = await Promise.allSettled(
    subscriptions.map((row) => webpush.sendNotification(row.subscription, payload)),
  );

  // 6. B9: a 404/410 from the push service means the endpoint no longer exists
  //    (app removed from the Home Screen, permission revoked, new phone). Delete
  //    those rows so they aren't retried forever.
  const goneIds = results
    .map((r, i) => (r.status === 'rejected' && [404, 410].includes((r.reason as { statusCode?: number })?.statusCode ?? 0))
      ? subscriptions[i].id
      : null)
    .filter((id): id is string => !!id);
  if (goneIds.length) {
    const { error: pruneError } = await supabase.from('push_subscriptions').delete().in('id', goneIds);
    if (pruneError) console.error('notify-care-log: prune error:', pruneError);
  }

  return new Response('ok', { headers: CORS_HEADERS });
});
