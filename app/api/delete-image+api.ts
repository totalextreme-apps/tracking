import crypto from 'crypto';
import { supabase } from '@/lib/supabase';

export async function POST(request: Request) {
    try {
        const authHeader = request.headers.get('Authorization') || '';
        const token = authHeader.replace('Bearer ', '');

        if (!token) {
            return Response.json({ error: 'Unauthorized: Missing token' }, { status: 401 });
        }

        const { data: { user }, error: authError } = await supabase.auth.getUser(token);

        if (authError || !user) {
            return Response.json({ error: 'Unauthorized: Invalid token' }, { status: 401 });
        }

        const { imageUrl } = await request.json();

        if (!imageUrl || !imageUrl.includes('cloudinary.com')) {
            return Response.json({ error: 'Invalid or missing image URL' }, { status: 400 });
        }

        const cloudName = process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME;
        const apiKey = process.env.EXPO_PUBLIC_CLOUDINARY_API_KEY;
        const apiSecret = process.env.CLOUDINARY_API_SECRET;

        if (!cloudName || !apiKey || !apiSecret) {
            return Response.json({ error: 'Cloudinary server-side configuration missing' }, { status: 500 });
        }

        // 1. Extract Public ID from URL (handles folders, version segments, and transformations)
        // Examples:
        //   https://res.cloudinary.com/cloud/image/upload/v123/public_id.jpg -> public_id
        //   https://res.cloudinary.com/cloud/image/upload/v123/folder/sub/public_id.webp -> folder/sub/public_id
        //   https://res.cloudinary.com/cloud/image/upload/f_auto,q_auto,w_800/v123/folder/public_id.jpg -> folder/public_id
        const cleanUrl = imageUrl.split('?')[0].split('#')[0];
        let publicId = '';
        const uploadMarker = '/upload/';
        const uploadIdx = cleanUrl.indexOf(uploadMarker);
        if (uploadIdx !== -1) {
            const afterUpload = cleanUrl.slice(uploadIdx + uploadMarker.length);
            const segments = afterUpload.split('/').filter(Boolean);
            // Strip leading transformation segments (e.g. f_auto,q_auto,w_800) and version segment (v123456)
            let startIdx = 0;
            while (
                startIdx < segments.length - 1 &&
                (segments[startIdx].includes(',') ||
                    /^(f|q|w|h|c|g|dpr|e|t|ar|b|bo|co|fl|l|o|r|x|y|z)_/.test(segments[startIdx]))
            ) {
                startIdx++;
            }
            if (startIdx < segments.length - 1 && /^v\d+$/.test(segments[startIdx])) {
                startIdx++;
            }
            const pathWithExt = segments.slice(startIdx).join('/');
            publicId = decodeURIComponent(pathWithExt.replace(/\.[^/.]+$/, ''));
        } else {
            const parts = cleanUrl.split('/');
            const lastPart = parts[parts.length - 1] || '';
            publicId = decodeURIComponent(lastPart.replace(/\.[^/.]+$/, ''));
        }

        if (!publicId) {
            return Response.json({ error: 'Could not parse public ID' }, { status: 400 });
        }

        // 2. Generate Signature for Cloudinary API
        const timestamp = Math.round(new Date().getTime() / 1000).toString();
        const signatureString = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;

        const signature = crypto
            .createHash('sha1')
            .update(signatureString)
            .digest('hex');


        // 3. Call Cloudinary Destroy API
        const formData = new FormData();
        formData.append('public_id', publicId);
        formData.append('api_key', apiKey);
        formData.append('timestamp', timestamp);
        formData.append('signature', signature);

        const response = await fetch(
            `https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`,
            {
                method: 'POST',
                body: formData,
            }
        );

        const result = await response.json();

        if (result.result === 'ok' || result.result === 'not found') {
            return Response.json({ success: true, publicId, status: result.result });
        } else {
            console.error('Cloudinary destroy failed:', result);
            return Response.json({ error: 'Cloudinary deletion failed', details: result }, { status: 500 });
        }

    } catch (error: any) {
        console.error('Delete image API error:', error);
        return Response.json({ error: 'Internal Server Error', message: error.message }, { status: 500 });
    }
}
