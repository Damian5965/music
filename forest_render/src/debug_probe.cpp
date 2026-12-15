#include "shade.hpp"
#include <cstdio>
int main() {
    Config cfg; cfg.frames = 960;
    Scene sc; sc.build(cfg);
    printf("prims=%zu trees=%zu\n", sc.prims.size(), sc.trees.size());
    CamPose cp = camera_at(300/24.0f, cfg);
    printf("cam=(%.2f,%.2f,%.2f) fwd=(%.3f,%.3f,%.3f)\n", cp.pos.x,cp.pos.y,cp.pos.z,cp.fwd.x,cp.fwd.y,cp.fwd.z);
    // trees ahead within 120m
    int n=0;
    for (auto& t : sc.trees) {
        float dz = t.pos.z - cp.pos.z;
        if (dz > -10 && dz < 120) { 
            if (n++ < 12) printf("  tree z=%.1f x=%.1f prims=%d..%d\n", t.pos.z, t.pos.x, t.prim_start, t.prim_start+t.prim_count);
        }
    }
    printf("trees ahead: %d\n", n);
    // cast ray toward nearest ahead tree trunk base+3m
    for (auto& t : sc.trees) {
        float dz = t.pos.z - cp.pos.z;
        if (dz > 15 && dz < 60) {
            Vec3 target = t.pos + Vec3(0, 3, 0);
            Vec3 rd = normalize(target - cp.pos);
            Hit h;
            bool hit = trace_scene(sc, cp.pos, rd, 0.02f, 500.0f, h, 12345);
            printf("probe tree z=%.1f: hit=%d t=%.2f (expect ~%.2f) mat=%d prim=%d\n",
                   t.pos.z, hit, hit?h.t:-1.0f, length(target-cp.pos), hit?h.material:-1, hit?h.prim:-1);
            break;
        }
    }
    // ground shadow probe: sample shadow at road point 20m ahead
    Vec3 gp = cp.pos + cp.fwd*20.0f; gp.y = 0.05f;
    bool lit = sun_shadow(sc, gp, sun_dir(), 110.0f);
    printf("ground@20m ahead: sunlit=%d\n", lit);
    return 0;
}
