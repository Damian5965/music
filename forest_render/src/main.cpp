// main.cpp — custom cinematic forest-drive renderer.
// Pipeline: primary raytrace (interior + forest + ground) -> sun/sky lighting ->
// volumetric god rays -> windshield layer -> motion blur -> DoF ->
// anamorphic streak + bloom -> barrel/CA -> ACES grade -> grain -> PPM.
#include "shade.hpp"
#include <omp.h>
#include <string>
#include <vector>
#include <sys/stat.h>
#include <ctime>

static inline Vec3 cam_ray(const CamPose& cp, float sx, float sy, float tanH, float tanV) {
    return normalize(cp.fwd + cp.right * (sx * tanH) + cp.up * (sy * tanV));
}

// project world point to pixel coords (returns false if behind)
static inline bool project(const CamPose& cp, const Vec3& p, float W, float H,
                           float tanH, float tanV, float& px, float& py) {
    Vec3 d = p - cp.pos;
    float z = dot(d, cp.fwd);
    if (z < 0.05f) return false;
    float x = dot(d, cp.right) / z;
    float y = dot(d, cp.up) / z;
    px = (x / tanH * 0.5f + 0.5f) * W;
    py = (0.5f - y / tanV * 0.5f) * H;
    return true;
}

// ---------------- frame buffers ----------------
struct FrameBuf {
    std::vector<float> hdr;     // 3
    std::vector<float> depth;   // scene t (large for interior? separate)
    std::vector<float> idepth;  // interior t,0 if none
    std::vector<unsigned char> imask;
    std::vector<float> vel;     // 2 (pixels)
    std::vector<float> coc;     // per-pixel blur radius (px)
    int W, H;
    void alloc(int w, int h) {
        W = w; H = h;
        hdr.assign((size_t)w * h * 3, 0.0f);
        depth.assign((size_t)w * h, 1e4f);
        idepth.assign((size_t)w * h, 0.0f);
        imask.assign((size_t)w * h, 0);
        vel.assign((size_t)w * h * 2, 0.0f);
        coc.assign((size_t)w * h, 0.0f);
    }
};

static inline float coc_from_depth(float z) {
    // sharp from ~8m to ~30m; very soft close; slight far softness
    float near = 26.0f * std::pow(clampf((8.0f - z) / 7.5f, 0.0f, 1.0f), 1.4f);
    float far = 6.5f * clampf((z - 35.0f) / 130.0f, 0.0f, 1.0f);
    return near + far;
}

// global frame index for grain animation (set in main loop)
int frame_global = 0;
bool g_no_post = false;

// ---------------- render one frame ----------------
static void render_frame(const Scene& sc, const Config& cfg, int frame,
                         const CamPose& cp, const CamPose& cp_prev, FrameBuf& fb) {
    const int W = fb.W, H = fb.H;
    const float aspect = (float)W / H;
    const float tanH = std::tan(76.0f * 3.14159265f / 180.0f * 0.5f);
    const float tanV = tanH / aspect;
    const Vec3 S = sun_dir();
    // sun in camera space
    const Vec3 Scam(dot(S, cp.right), dot(S, cp.up), dot(S, cp.fwd));
    const int vol_steps = cfg.quality == 0 ? 12 : (cfg.quality == 1 ? 18 : 26);
    const int ss = cfg.ss;

    #pragma omp parallel for schedule(dynamic, 4)
    for (int y = 0; y < H; y++) {
        for (int x = 0; x < W; x++) {
            size_t idx = ((size_t)y * W + x);
            u32 seed = hash_u32((u32)(frame * 92837111u + y * 689287499u + x * 283923481u));
            // supersample jitter
            int sx_i = 0, sy_i = 0;
            float jx = rng_float(seed), jy = rng_float(seed);
            if (ss == 2) { sx_i = x & 1; sy_i = (y >> 1) & 1; }  // unused path below

            float sum[3] = {0, 0, 0};
            int nsamp = 1;
            float px_base = x, py_base = y;
            (void)sx_i; (void)sy_i;
            if (ss == 2) { nsamp = 4; }

            float acc_depth = 0, acc_idepth = 0;
            int acc_imask = 0;
            float acc_vx = 0, acc_vy = 0, acc_coc = 0;
            float wsum = 0;

            for (int s = 0; s < nsamp; s++) {
                float ox = (s == 0) ? jx : ((s == 1) ? 0.75f + jx * 0.25f : (s == 2) ? jx * 0.25f : 0.25f + jx * 0.5f);
                float oy = (s == 0) ? jy : ((s == 1) ? jy * 0.25f : (s == 2) ? 0.75f + jy * 0.25f : 0.25f + jy * 0.5f);
                (void)px_base; (void)py_base;
                float sx = ((x + ox) / W * 2.0f - 1.0f);
                float sy = 1.0f - (y + oy) / H * 2.0f;
                Vec3 rd = cam_ray(cp, sx, sy, tanH, tanV);
                Vec3 ro = cp.pos;

                Hit hi, he;
                bool has_i = trace_interior(Vec3(0, 0, 0), rd, 4.0f, hi);
                bool has_e = trace_scene(sc, ro, rd, 0.02f, 1600.0f, he, seed);

                float zbuf;      // for DoF / MB
                Vec3 wpos(0, 0, 0);
                int interior = 0;
                Vec3 col(0, 0, 0);

                if (has_i && (!has_e || hi.t < he.t)) {
                    interior = 1;
                    col = shade_interior(hi, rd, Scam);
                    zbuf = hi.t;
                    wpos = Vec3(0, 0, -1);  // sentinel: no world motion
                } else if (has_e) {
                    zbuf = he.t;
                    wpos = he.p;
                    col = shade_exterior(sc, he, rd, S, seed);
                    // volumetrics (fog + god rays)
                    float tvol = std::min(he.t, 260.0f);
                    VolOut v = volumetrics(sc, ro, rd, tvol, S, seed, vol_steps);
                    col = col * v.trans + v.inscatter;
                } else {
                    // sky + hills backdrop
                    float th;
                    if (hills_hit(sc, ro, rd, th)) {
                        Vec3 hp = ro + rd * th;
                        float fog = 1.0f - std::exp(-th * 0.0042f);
                        Vec3 hill_alb(0.10f, 0.115f, 0.085f);
                        Vec3 hcol = hill_alb * (ambient_sky(Vec3(0, 1, 0)) * 0.9f) *
                                    (0.5f + 0.5f * std::max(0.0f, dot(Vec3(0, 1, 0), -S)));
                        hcol += sun_color() * 0.02f;
                        Vec3 hfar = sky_color(rd, S) * 0.9f;
                        col = lerp(hcol, hfar, fog);
                        zbuf = th;
                        wpos = hp;
                    } else {
                        col = sky_color(rd, S);
                        zbuf = 1500.0f;
                        wpos = ro + rd * 1500.0f;
                    }
                    float tvol = 240.0f;
                    VolOut v = volumetrics(sc, ro, rd, tvol, S, seed, vol_steps);
                    col = col * v.trans + v.inscatter;
                }

                // motion-blur velocity (screen px), scene pixels only
                float vx = 0, vy = 0;
                if (!interior) {
                    float pnx, pny, ppx, ppy;
                    if (project(cp, wpos, (float)W, (float)H, tanH, tanV, pnx, pny) &&
                        project(cp_prev, wpos, (float)W, (float)H, tanH, tanV, ppx, ppy)) {
                        vx = (pnx - ppx) * 0.5f; vy = (pny - ppy) * 0.5f;   // 180deg shutter
                        float m = std::sqrt(vx * vx + vy * vy);
                        if (m > 26.0f) { vx *= 26.0f / m; vy *= 26.0f / m; }
                    }
                }

                float coc = coc_from_depth(zbuf);

                sum[0] += col.x; sum[1] += col.y; sum[2] += col.z;
                acc_depth += zbuf;
                acc_idepth += interior ? zbuf : 0.0f;
                acc_imask += interior;
                acc_vx += vx; acc_vy += vy;
                acc_coc += coc;
                wsum += 1.0f;
            }

            float inv = 1.0f / wsum;
            fb.hdr[idx * 3 + 0] = sum[0] * inv;
            fb.hdr[idx * 3 + 1] = sum[1] * inv;
            fb.hdr[idx * 3 + 2] = sum[2] * inv;
            fb.depth[idx] = acc_depth * inv;
            fb.idepth[idx] = acc_idepth * inv;
            fb.imask[idx] = (unsigned char)(acc_imask * inv + 0.5f);
            fb.vel[idx * 2 + 0] = acc_vx * inv;
            fb.vel[idx * 2 + 1] = acc_vy * inv;
            fb.coc[idx] = acc_coc * inv;

            // windshield glass layer (scene pixels only): reflection ghost + dirt glow
            if (!fb.imask[idx]) {
                float sx = ((x + jx) / W * 2.0f - 1.0f);
                float sy = 1.0f - (y + jy) / H * 2.0f;
                Vec3 rd = cam_ray(cp, sx, sy, tanH, tanV);
                // ghost: mirrored interior ray (dash image in upper windshield)
                if (sy > -0.05f) {
                    Vec3 rdg = normalize(Vec3(rd.x, -(rd.y - 0.16f) * 0.85f, rd.z));
                    Hit hg;
                    if (trace_interior(Vec3(0, 0, 0), rdg, 4.0f, hg)) {
                        Vec3 gcol = shade_interior(hg, rdg, Scam);
                        float mask = smoothstepf(-0.05f, 0.55f, sy) * 0.055f;
                        float fres = 0.4f + 0.6f * clampf(rd.y * 2.2f + 0.35f, 0.0f, 1.0f);
                        fb.hdr[idx * 3 + 0] += gcol.x * mask * fres;
                        fb.hdr[idx * 3 + 1] += gcol.y * mask * fres;
                        fb.hdr[idx * 3 + 2] += gcol.z * mask * fres;
                    }
                }
                // glass dirt forward-scatter around sun
                float sunang = std::max(0.0f, dot(rd, S));
                if (sunang > 0.55f) {
                    float dirt = 0.45f + 0.55f * vnoise(sx * 7.0f, sy * 19.0f, 3.3f);
                    float glow = std::pow(sunang, 17.0f) * dirt;
                    float streaky = 0.5f + 0.5f * vnoise(sx * 3.0f, sy * 40.0f, 9.1f);
                    Vec3 gcol = Vec3(1.0f, 0.55f, 0.26f) * (glow * streaky * 0.55f);
                    fb.hdr[idx * 3 + 0] += gcol.x;
                    fb.hdr[idx * 3 + 1] += gcol.y;
                    fb.hdr[idx * 3 + 2] += gcol.z;
                }
            }
        }
    }
}

// ---------------- post ----------------
static void post_process(const Config& cfg, const FrameBuf& fb, std::vector<float>& out_hdr) {
    const int W = fb.W, H = fb.H;
    const size_t N = (size_t)W * H;
    std::vector<float> a(fb.hdr);   // working buffer

    // ---- 1. motion blur (gather along velocity) ----
    {
        std::vector<float> b(a.size());
        const float taps[5] = {-0.5f, -0.25f, 0.0f, 0.25f, 0.5f};
        const float wts[5] = {0.20f, 0.22f, 0.16f, 0.22f, 0.20f};
        #pragma omp parallel for schedule(static)
        for (int y = 0; y < H; y++) {
            for (int x = 0; x < W; x++) {
                size_t i = (size_t)y * W + x;
                float vx = fb.vel[i * 2], vy = fb.vel[i * 2 + 1];
                if (vx * vx + vy * vy < 0.56f) {
                    b[i * 3] = a[i * 3]; b[i * 3 + 1] = a[i * 3 + 1]; b[i * 3 + 2] = a[i * 3 + 2];
                    continue;
                }
                float r[3] = {0, 0, 0};
                for (int t = 0; t < 5; t++) {
                    float fx = x + vx * taps[t];
                    float fy = y + vy * taps[t];
                    int ix = (int)clampf(fx, 0.0f, W - 1.001f);
                    int iy = (int)clampf(fy, 0.0f, H - 1.001f);
                    size_t j = (size_t)iy * W + ix;
                    r[0] += a[j * 3] * wts[t];
                    r[1] += a[j * 3 + 1] * wts[t];
                    r[2] += a[j * 3 + 2] * wts[t];
                }
                b[i * 3] = r[0]; b[i * 3 + 1] = r[1]; b[i * 3 + 2] = r[2];
            }
        }
        a.swap(b);
    }

    // ---- 2. depth of field (separable, per-pixel radius, elliptical x1.5) ----
    {
        std::vector<float> b(a.size());
        auto blur_pass = [&](bool horizontal) {
            #pragma omp parallel for schedule(static)
            for (int y = 0; y < H; y++) {
                for (int x = 0; x < W; x++) {
                    size_t i = (size_t)y * W + x;
                    float r = fb.coc[i] * (horizontal ? 1.5f : 1.0f);
                    if (r < 0.6f) {
                        b[i * 3] = a[i * 3]; b[i * 3 + 1] = a[i * 3 + 1]; b[i * 3 + 2] = a[i * 3 + 2];
                        continue;
                    }
                    int rad = (int)std::min(r, 30.0f);
                    float sum[3] = {0, 0, 0}, wsum = 0;
                    float sigma = r * 0.5f + 0.5f;
                    for (int k = -rad; k <= rad; k++) {
                        float w = std::exp(-(k * k) / (2.0f * sigma * sigma));
                        int xx = horizontal ? x + k : x;
                        int yy = horizontal ? y : y + k;
                        if (xx < 0 || xx >= W || yy < 0 || yy >= H) continue;
                        size_t j = (size_t)yy * W + xx;
                        sum[0] += a[j * 3] * w;
                        sum[1] += a[j * 3 + 1] * w;
                        sum[2] += a[j * 3 + 2] * w;
                        wsum += w;
                    }
                    float iw = 1.0f / wsum;
                    b[i * 3] = sum[0] * iw; b[i * 3 + 1] = sum[1] * iw; b[i * 3 + 2] = sum[2] * iw;
                }
            }
            a.swap(b);
        };
        blur_pass(true);
        blur_pass(false);
    }

    // ---- 3. anamorphic streak + bloom (quarter res) ----
    const int QW = W / 4, QH = H / 4;
    std::vector<float> q((size_t)QW * QH * 3, 0.0f);
    std::vector<float> q2(q.size(), 0.0f);
    #pragma omp parallel for schedule(static)
    for (int y = 0; y < QH; y++) {
        for (int x = 0; x < QW; x++) {
            size_t i = ((size_t)y * 4 + 2) * W + (x * 4 + 2);
            float r = a[i * 3], g = a[i * 3 + 1], bl = a[i * 3 + 2];
            float lum = 0.30f * r + 0.55f * g + 0.15f * bl;
            float th = std::max(0.0f, lum - 1.1f);
            if (th > 0) {
                float k = th / std::max(lum, 1e-4f);
                size_t j = ((size_t)y * QW + x) * 3;
                q[j] = r * k; q[j + 1] = g * k; q[j + 2] = bl * k;
            }
        }
    }
    auto hblur = [&](std::vector<float>& src, std::vector<float>& dst, float sigma) {
        int rad = (int)std::min(sigma * 2.5f, (float)(QW / 2 - 1));
        #pragma omp parallel for schedule(static)
        for (int y = 0; y < QH; y++) {
            for (int x = 0; x < QW; x++) {
                float s[3] = {0, 0, 0}, wsum = 0;
                for (int k = -rad; k <= rad; k++) {
                    int xx = x + k;
                    if (xx < 0 || xx >= QW) continue;
                    float w = std::exp(-(k * k) / (2.0f * sigma * sigma));
                    size_t j = ((size_t)y * QW + xx) * 3;
                    s[0] += src[j] * w; s[1] += src[j + 1] * w; s[2] += src[j + 2] * w;
                    wsum += w;
                }
                size_t j = ((size_t)y * QW + x) * 3;
                dst[j] = s[0] / wsum; dst[j + 1] = s[1] / wsum; dst[j + 2] = s[2] / wsum;
            }
        }
    };
    auto vblur = [&](std::vector<float>& src, std::vector<float>& dst, float sigma) {
        int rad = (int)std::min(sigma * 2.5f, (float)(QH / 2 - 1));
        #pragma omp parallel for schedule(static)
        for (int y = 0; y < QH; y++) {
            for (int x = 0; x < QW; x++) {
                float s[3] = {0, 0, 0}, wsum = 0;
                for (int k = -rad; k <= rad; k++) {
                    int yy = y + k;
                    if (yy < 0 || yy >= QH) continue;
                    float w = std::exp(-(k * k) / (2.0f * sigma * sigma));
                    size_t j = ((size_t)yy * QW + x) * 3;
                    s[0] += src[j] * w; s[1] += src[j + 1] * w; s[2] += src[j + 2] * w;
                    wsum += w;
                }
                size_t j = ((size_t)y * QW + x) * 3;
                dst[j] = s[0] / wsum; dst[j + 1] = s[1] / wsum; dst[j + 2] = s[2] / wsum;
            }
        }
    };
    // anamorphic: long horizontal only
    hblur(q, q2, 3.0f);
    hblur(q2, q, 10.0f);
    hblur(q, q2, 34.0f);   // q2 = streak
    // bloom: isotropic
    std::vector<float> bq(q.size()), bq2(q.size());
    hblur(q, bq, 5.0f);
    vblur(bq, bq2, 5.0f);
    hblur(bq2, bq, 12.0f);
    vblur(bq, bq2, 12.0f); // bq2 = bloom

    // ---- 4. composite + lens + grade ----
    out_hdr.resize(a.size());
    const float k_dist = 0.055f;       // barrel
    const float k_ca = 0.0045f;        // chromatic aberration radial
    const float aspect = (float)W / H;

    #pragma omp parallel for schedule(static)
    for (int y = 0; y < H; y++) {
        for (int x = 0; x < W; x++) {
            size_t i = (size_t)y * W + x;
            float u = (x + 0.5f) / W * 2.0f - 1.0f;
            float v = 1.0f - (y + 0.5f) / H * 2.0f;
            float r2 = u * u + v * v;
            // barrel sampling + per-channel CA
            auto sample = [&](float scale, int ch) {
                float su = u * scale, sv = v * scale;
                float fx = (su * 0.5f + 0.5f) * W - 0.5f;
                float fy = (0.5f - sv * 0.5f) * H - 0.5f;
                int ix = (int)clampf(fx, 0.0f, W - 1.001f);
                int iy = (int)clampf(fy, 0.0f, H - 1.001f);
                return a[((size_t)iy * W + ix) * 3 + ch];
            };
            float base = 1.0f + k_dist * r2;
            float caR = base + k_ca * r2;
            float caB = base - k_ca * r2;
            float c[3];
            c[0] = sample(caR, 0);
            c[1] = sample(base, 1);
            c[2] = sample(caB, 2);

            // streak & bloom (no distortion, cheap)
            size_t qi = ((size_t)std::min((int)((y) / 4), QH - 1)) * QW +
                        std::min((int)((x) / 4), QW - 1);
            c[0] += q2[qi * 3 + 0] * 0.45f;
            c[1] += q2[qi * 3 + 1] * 0.80f;
            c[2] += q2[qi * 3 + 2] * 1.95f;
            c[0] += bq2[qi * 3 + 0] * 0.50f;
            c[1] += bq2[qi * 3 + 1] * 0.34f;
            c[2] += bq2[qi * 3 + 2] * 0.22f;

            // exposure
            float ex = cfg.exposure;
            c[0] *= ex; c[1] *= ex; c[2] *= ex;

            // vignette (soft, anamorphic-ish wider horizontally)
            float vig = 1.0f - 0.40f * std::pow(r2 * 0.85f + 0.10f, 1.35f);
            c[0] *= vig; c[1] *= vig; c[2] *= vig;

            Vec3 t = aces_tonemap(Vec3(c[0], c[1], c[2]));

            // cinematic split-tone grade
            float lum = 0.2126f * t.x + 0.7152f * t.y + 0.0722f * t.z;
            float shadow_m = 1.0f - smoothstepf(0.0f, 0.45f, lum);
            float high_m = smoothstepf(0.55f, 1.0f, lum);
            t.x += high_m * 0.020f + shadow_m * 0.002f;
            t.y += high_m * 0.006f + shadow_m * 0.004f;
            t.z += shadow_m * 0.016f - high_m * 0.004f;
            // slight saturation push
            lum = 0.2126f * t.x + 0.7152f * t.y + 0.0722f * t.z;
            t.x = lerpf(lum, t.x, 1.07f);
            t.y = lerpf(lum, t.y, 1.07f);
            t.z = lerpf(lum, t.z, 1.07f);

            // film grain (animated, stronger in shadows)
            u32 gs = hash_u32((u32)(i * 2654435761u) ^ (u32)(frame_global * 40503u));
            float gr = (int)(gs >> 16) / 32768.0f - 1.0f;
            float gamt = 0.013f * (0.45f + 0.9f * (1.0f - lum));
            t.x += gr * gamt; t.y += gr * gamt * 0.92f; t.z += gr * gamt * 1.05f;

            out_hdr[i * 3 + 0] = t.x;
            out_hdr[i * 3 + 1] = t.y;
            out_hdr[i * 3 + 2] = t.z;
        }
    }
}

// ---------------- PPM writer ----------------
static bool write_ppm(const char* path, const std::vector<float>& hdr, int W, int H) {
    std::vector<unsigned char> px((size_t)W * H * 3);
    for (size_t i = 0; i < (size_t)W * H; i++) {
        px[i * 3 + 0] = (unsigned char)(clampf(srgb_encode(hdr[i * 3 + 0]), 0, 1) * 255.0f + 0.5f);
        px[i * 3 + 1] = (unsigned char)(clampf(srgb_encode(hdr[i * 3 + 1]), 0, 1) * 255.0f + 0.5f);
        px[i * 3 + 2] = (unsigned char)(clampf(srgb_encode(hdr[i * 3 + 2]), 0, 1) * 255.0f + 0.5f);
    }
    FILE* f = fopen(path, "wb");
    if (!f) return false;
    fprintf(f, "P6\n%d %d\n255\n", W, H);
    fwrite(px.data(), 1, px.size(), f);
    fclose(f);
    return true;
}

// ---------------- main ----------------
int main(int argc, char** argv) {
    Config cfg;
    int end_frame = -1;
    for (int i = 1; i < argc; i++) {
        std::string a = argv[i];
        auto next = [&]() -> const char* { return (i + 1 < argc) ? argv[++i] : ""; };
        if (a == "--width") cfg.width = atoi(next());
        else if (a == "--height") cfg.height = atoi(next());
        else if (a == "--fps") cfg.fps = atoi(next());
        else if (a == "--frames") cfg.frames = atoi(next());
        else if (a == "--start") cfg.start_frame = atoi(next());
        else if (a == "--end") end_frame = atoi(next());
        else if (a == "--out") cfg.out_dir = next();
        else if (a == "--ss") cfg.ss = atoi(next());
        else if (a == "--quality") cfg.quality = atoi(next());
        else if (a == "--exposure") cfg.exposure = atof(next());
        else if (a == "--threads") cfg.threads = atoi(next());
        else if (a == "--no-resume") cfg.resume = false;
        else if (a == "--speed") cfg.speed = atof(next());
        else if (a == "--quiet") cfg.quiet = true;
        else if (a == "--no-post") g_no_post = true;
        else if (a == "--help") {
            printf("forest_render --width W --height H --fps N --frames N --start N --end N --out DIR --ss1|2 --quality0..2 --exposure F --threads N --no-resume\n");
            return 0;
        }
    }
    if (end_frame < 0) end_frame = cfg.frames - 1;

    omp_set_num_threads(cfg.threads > 0 ? cfg.threads : 2);
    mkdir(cfg.out_dir, 0755);

    fprintf(stderr, "[forest_render] build scene...\n");
    Scene sc;
    sc.build(cfg);
    fprintf(stderr, "[forest_render] %zu prims, %zu trees\n", sc.prims.size(), sc.trees.size());

    FrameBuf fb;
    fb.alloc(cfg.width, cfg.height);
    std::vector<float> out_hdr;

    struct stat st;
    int rendered = 0;
    double t_start = omp_get_wtime();

    for (int frame = cfg.start_frame; frame <= end_frame; frame++) {
        char path[512];
        snprintf(path, sizeof(path), "%s/f_%04d.ppm", cfg.out_dir, frame);
        if (cfg.resume && stat(path, &st) == 0 && st.st_size > 1000) continue;

        float t = frame / (float)cfg.fps;
        float t_prev = (frame - SHUTTER * cfg.fps) / (float)cfg.fps;  // shutter start
        CamPose cp = camera_at(t, cfg);
        CamPose cp_prev = camera_at(t - 1.0f / cfg.fps, cfg);         // full frame before
        (void)t_prev;
        frame_global = frame;

        double f0 = omp_get_wtime();
        render_frame(sc, cfg, frame, cp, cp_prev, fb);
        if (g_no_post) {
            out_hdr.resize(fb.hdr.size());
            for (size_t i = 0; i < out_hdr.size(); i++) {
                float v = fb.hdr[i];
                if (v < 0) v = 0;
                out_hdr[i] = aces_tonemap(Vec3(v)).x;  // per-channel below
                out_hdr[i] = v;  // keep linear; writer will clamp via srgb_encode of tonemapped? use raw clamp
            }
            // tonemap properly per pixel
            for (size_t i = 0; i < out_hdr.size(); i += 3) {
                Vec3 t = aces_tonemap(Vec3(fb.hdr[i], fb.hdr[i+1], fb.hdr[i+2]));
                out_hdr[i] = t.x; out_hdr[i+1] = t.y; out_hdr[i+2] = t.z;
            }
        } else {
            post_process(cfg, fb, out_hdr);
        }
        write_ppm(path, out_hdr, cfg.width, cfg.height);
        rendered++;

        double dt = omp_get_wtime() - f0;
        double done = rendered;
        double total = (double)(end_frame - cfg.start_frame + 1);
        double elapsed = omp_get_wtime() - t_start;
        double eta = (elapsed / done) * (total - done);
        if (!cfg.quiet && (frame % 5 == 0 || dt > 0)) {
            fprintf(stderr, "[frame %4d/%d] %.2fs  | rendered %d  | elapsed %.1fmin  | ETA %.1fmin\n",
                    frame, end_frame, dt, rendered, elapsed / 60.0, eta / 60.0);
        }
    }
    fprintf(stderr, "[forest_render] done: %d frames in %.1f min\n", rendered,
            (omp_get_wtime() - t_start) / 60.0);
    return 0;
}
