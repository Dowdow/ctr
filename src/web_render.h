#pragma once // included by platform/native_renderer.c (patch 015)
// Internal resolution: the engine draws its polygons into a framebuffer the size of the PSX display (~512x240), then
// scales it up to the window. On the web it is g_webRenderScale times bigger, chosen from the window size
// (src/web_platform.c), so 3D edges and text stay sharp on a big screen. Textures keep their PSX resolution.
// Patch 015 scales the main render target, the VRAM -> framebuffer copy, the clip and clear scissors; offscreen
// (render-to-VRAM) targets and the framebuffer -> VRAM pack stay at PSX size.
extern int g_webRenderScale;
#define CTR_RENDER_SCALE g_webRenderScale

// The engine shows each frame from its emulated VRAM, where the framebuffer is packed at PSX size (screen-copy effects
// read it there): a bigger framebuffer would be scaled back down. Above scale 1 the frame is copied straight from the
// framebuffer to the window instead (patch 015: Platform_EndScene calls this), in the same letterbox; the VRAM copy is still made.
static int s_webSharpFrames; // frames shown this way, for tests/smoke-web.mjs
EMSCRIPTEN_KEEPALIVE int WebRender_SharpFrames(void) { return s_webSharpFrames; }
static void WebRender_PresentMainTarget(void)
{
	s_webSharpFrames++;
	const SDL_Rect v = s_presentViewport;
	glBindFramebuffer(GL_READ_FRAMEBUFFER, s_mainRenderTarget.framebuffer);
	glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
	glDisable(GL_SCISSOR_TEST);
	// same row order as the window; linear when shrinking a little, nearest when enlarging (at the scale limit) like
	// the 1x path, linear would blur it
	const GLenum filter = s_mainRenderTarget.height >= v.h ? GL_LINEAR : GL_NEAREST;
	glBlitFramebuffer(0, 0, s_mainRenderTarget.width, s_mainRenderTarget.height, v.x, v.y, v.x + v.w, v.y + v.h, GL_COLOR_BUFFER_BIT, filter);
	glBindFramebuffer(GL_FRAMEBUFFER, 0);
	s_previousScissorState = 0;
}
