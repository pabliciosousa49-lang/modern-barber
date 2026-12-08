import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getServiceClient } from './_lib/supabaseClient.js';
import { requireMethod, sendError, sendJson, ApiError } from './_lib/http.js';
import { barbersQuerySchema } from './_lib/validation.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, 'GET')) return;

  try {
    const parsed = barbersQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new ApiError(422, 'invalid_body');
    const { service_id } = parsed.data;

    const client = getServiceClient();

    if (service_id) {
      const { data, error } = await client
        .from('barber_services')
        .select('barbers:barber_id(id, display_name, bio, photo_url, is_active)')
        .eq('service_id', service_id)
        .eq('is_active', true);
      if (error) throw error;

      const barbers = (data ?? [])
        .map((row: any) => row.barbers)
        .filter((b: any) => b && b.is_active)
        .map(({ id, display_name, bio, photo_url }: any) => ({ id, display_name, bio, photo_url }));

      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      sendJson(res, 200, { barbers });
      return;
    }

    const { data, error } = await client
      .from('barbers')
      .select('id, display_name, bio, photo_url')
      .eq('is_active', true)
      .order('display_name', { ascending: true });
    if (error) throw error;

    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    sendJson(res, 200, { barbers: data ?? [] });
  } catch (err) {
    sendError(res, err);
  }
}
