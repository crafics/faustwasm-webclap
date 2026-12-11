import("stdfaust.lib");
songpos = hslider("pos[midi:songpos]", 0, 0, 1e7, 1);
pat = hslider("pattern", 0, 0, 1, 1);
idx = int(songpos) % 8;
process = (par(p, 2, par(i, 8, hslider("f0/p%2p/s%2i", 0, 0, 127, 1))) : par(q, 2, ba.selectn(8, idx)) : ba.selectn(2, pat)) : hbargraph("out", 0, 1e5);
