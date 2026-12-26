# CONTROL SYSTEM publishing module setup

## Current scope
The Post Composer saves drafts and can call the official publishing adapters currently implemented for Facebook Pages, Instagram image posts, and LinkedIn text posts. Google Business Profile, YouTube, Pinterest, X, and Threads can be selected and saved as drafts, but publishing is deliberately reported as unavailable until their official adapters are implemented and configured. TikTok is excluded.

This initial release accepts a publicly reachable media URL. It does not yet upload files or schedule posts automatically.

## Backend environment variables
Configure these on the backend host (Render) and in your local backend/.env. Never commit secret values.

Required to enable the publish endpoint:
- CONTROL_SYSTEM_PUBLISH_KEY: a long random secret entered in the Post Composer before publishing.

Facebook Page:
- FACEBOOK_PAGE_ID
- FACEBOOK_PAGE_ACCESS_TOKEN
- META_GRAPH_API_VERSION (optional; defaults to v23.0)

Instagram:
- INSTAGRAM_USER_ID
- INSTAGRAM_ACCESS_TOKEN

LinkedIn:
- LINKEDIN_ACCESS_TOKEN
- LINKEDIN_AUTHOR_URN (for example, the authorized organization or member URN)
- LINKEDIN_VERSION (a currently supported LinkedIn API version in YYYYMM format)

Use tokens issued by the relevant official platform OAuth flow, with the correct publishing permissions and account ownership. Windsor.ai reporting credentials do not automatically authorize publishing.

## API
- GET /api/posts
- POST /api/posts with {caption, media_url, platforms}
- PUT /api/posts/{id}
- DELETE /api/posts/{id}
- POST /api/posts/{id}/publish with X-Publish-Key header

Publishing results are stored per platform. A post may be partially published; inspect each platform result before retrying to avoid duplicate posts.

## Important deployment/security notes
- Do not expose CONTROL_SYSTEM_PUBLISH_KEY or platform access tokens in frontend environment variables.
- Configure secrets only in backend environment settings.
- Use HTTPS in production.
- The current key is a simple shared publishing gate, not user login or role-based access control. Do not treat it as a replacement for the planned admin/customer authentication system.
- Review platform app review, permissions, media requirements, and current API versions before enabling production publishing.
