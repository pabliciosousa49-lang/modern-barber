import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getServiceClient } from './_lib/supabaseClient.js';
import { requireMethod, sendError, sendJson } from './_lib/http.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, 'GET')) return;

  try {
    const { data, error } = await getServiceClient()
      .from('services')
      .select('id, name, description, duration_minutes, price_cents, display_order')
      .eq('is_active', true)
      .order('display_order', { ascending: true });

    if (error) throw error;

    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    sendJson(res, 200, { services: data ?? [] });
  } catch (err) {
    sendError(res, err);
  }
}
