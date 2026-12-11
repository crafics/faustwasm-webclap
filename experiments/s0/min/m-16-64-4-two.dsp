import("stdfaust.lib");
songpos = hslider("pos[midi:songpos]", 0, 0, 1e7, 1);
pat = hslider("pattern", 0, 0, 15, 1);
idx = int(songpos) % 64;
process = (par(p, 16, par(i, 64, hslider("f0/p%2p/s%2i", 0, 0, 127, 1))) : par(q, 16, ba.selectn(64, idx)) : ba.selectn(16, pat)) + (par(p, 16, par(i, 64, hslider("f1/p%2p/s%2i", 0, 0, 127, 1))) : par(q, 16, ba.selectn(64, idx)) : ba.selectn(16, pat)) + (par(p, 16, par(i, 64, hslider("f2/p%2p/s%2i", 0, 0, 127, 1))) : par(q, 16, ba.selectn(64, idx)) : ba.selectn(16, pat)) + (par(p, 16, par(i, 64, hslider("f3/p%2p/s%2i", 0, 0, 127, 1))) : par(q, 16, ba.selectn(64, idx)) : ba.selectn(16, pat)) : hbargraph("out", 0, 1e5);
