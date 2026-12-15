#include "trace.hpp"
#include <cstdio>
int main() {
    // 1. direct cylinder test: axis at origin, r=0.3, h=7; ray from (0,3,-10) along +z
    Prim cyl; cyl.type = PRIM_CYL; cyl.material = 0; cyl.yaw = 0;
    cyl.c = {0,0,0}; cyl.r = {0.3f, 0.2f, 7.0f}; cyl.cut = 0;
    float t; float u,v; float nn[3];
    bool h = hit_cyl(cyl, {0,3,-10}, {0,0,1}, 0.001f, 100.f, t, u, v);
    printf("cyl direct: hit=%d t=%.3f (expect 9.7)\n", h, h?t:-1);

    // 2. grid test: build small scene with one tree, ray at it
    Config cfg; cfg.frames = 960;
    Scene sc; sc.build(cfg);
    // find a tree and shoot exactly at its trunk from close range
    for (auto& tr : sc.trees) {
        if (tr.pos.z > 250 && tr.pos.z < 270 && tr.pos.x < -30) {
            Vec3 from = {tr.pos.x + 25.0f, 3.0f, tr.pos.z - 5.0f};
            Vec3 to = {tr.pos.x, 3.0f, tr.pos.z};
            Vec3 rd = normalize(to - from);
            Hit hh;
            bool hit = trace_prims(sc, from, rd, 0.001f, 200.f, hh, 42);
            printf("tree at (%.1f,%.1f): straight-on hit=%d t=%.2f (expect 25.5) prim=%d mat=%d\n",
                   tr.pos.x, tr.pos.z, hit, hit?hh.t:-1, hit?hh.prim:-1, hit?hh.material:-1);
            // now from the actual camera position
            CamPose cp = camera_at(300/24.0f, cfg);
            Vec3 tgt = {tr.pos.x, 3.0f, tr.pos.z};
            Vec3 rd2 = normalize(tgt - cp.pos);
            Hit h2;
            bool hit2 = trace_prims(sc, cp.pos, rd2, 0.001f, 500.f, h2, 42);
            printf("  from camera (%.1f,%.1f,%.1f): hit=%d t=%.2f (expect %.2f)\n",
                   cp.pos.x, cp.pos.y, cp.pos.z, hit2, hit2?h2.t:-1, length(tgt-cp.pos));
            break;
        }
    }
    // 3. count prims in cells along a typical forward ray (z direction from camera)
    CamPose cp = camera_at(300/24.0f, cfg);
    {
        Vec3 rd = normalize(Vec3(-0.3f, 0.02f, 1.0f));
        Hit hh;
        bool hit = trace_prims(sc, cp.pos, rd, 0.001f, 400.f, hh, 7);
        printf("forward-left ray: hit=%d t=%.2f prim=%d mat=%d p=(%.1f,%.1f,%.1f)\n",
               hit, hit?hh.t:-1, hit?hh.prim:-1, hit?hh.material:-1,
               hit?hh.p.x:0, hit?hh.p.y:0, hit?hh.p.z:0);
    }
    return 0;
}
