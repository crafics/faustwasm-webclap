/* ------------------------------------------------------------
name: "tiny-two"
Code generated with Faust 2.85.9 (https://faust.grame.fr)
Compilation options: -lang cpp -fpga-mem-th 4 -ct 1 -es 1 -mcd 16 -mdd 1024 -mdy 33 -double -ftz 0
------------------------------------------------------------ */

#ifndef  __mydsp_H__
#define  __mydsp_H__

#ifndef FAUSTFLOAT
#define FAUSTFLOAT float
#endif 

#include <algorithm>
#include <cmath>
#include <cstdint>

#ifndef FAUSTCLASS 
#define FAUSTCLASS mydsp
#endif

#ifdef __APPLE__ 
#define exp10f __exp10f
#define exp10 __exp10
#endif

#if defined(_WIN32)
#define RESTRICT __restrict
#else
#define RESTRICT __restrict__
#endif


class mydsp : public dsp {
	
 private:
	
	FAUSTFLOAT fHslider0;
	FAUSTFLOAT fHslider1;
	FAUSTFLOAT fHslider2;
	FAUSTFLOAT fHslider3;
	FAUSTFLOAT fHslider4;
	FAUSTFLOAT fHslider5;
	FAUSTFLOAT fHslider6;
	FAUSTFLOAT fHslider7;
	FAUSTFLOAT fHslider8;
	FAUSTFLOAT fHslider9;
	FAUSTFLOAT fHslider10;
	FAUSTFLOAT fHslider11;
	FAUSTFLOAT fHslider12;
	FAUSTFLOAT fHslider13;
	FAUSTFLOAT fHslider14;
	FAUSTFLOAT fHslider15;
	FAUSTFLOAT fHslider16;
	FAUSTFLOAT fHslider17;
	FAUSTFLOAT fHbargraph0;
	int fSampleRate;
	
 public:
	mydsp() {
	}
	
	mydsp(const mydsp&) = default;
	
	virtual ~mydsp() = default;
	
	mydsp& operator=(const mydsp&) = default;
	
	void metadata(Meta* m) { 
		m->declare("basics.lib/name", "Faust Basic Element Library");
		m->declare("basics.lib/version", "1.22.0");
		m->declare("compile_options", "-lang cpp -fpga-mem-th 4 -ct 1 -es 1 -mcd 16 -mdd 1024 -mdy 33 -double -ftz 0");
		m->declare("filename", "tiny-two.dsp");
		m->declare("name", "tiny-two");
	}

	virtual int getNumInputs() {
		return 0;
	}
	virtual int getNumOutputs() {
		return 1;
	}
	
	static void classInit(int sample_rate) {
	}
	
	virtual void instanceConstants(int sample_rate) {
		fSampleRate = sample_rate;
	}
	
	virtual void instanceResetUserInterface() {
		fHslider0 = static_cast<FAUSTFLOAT>(0.0);
		fHslider1 = static_cast<FAUSTFLOAT>(0.0);
		fHslider2 = static_cast<FAUSTFLOAT>(0.0);
		fHslider3 = static_cast<FAUSTFLOAT>(0.0);
		fHslider4 = static_cast<FAUSTFLOAT>(0.0);
		fHslider5 = static_cast<FAUSTFLOAT>(0.0);
		fHslider6 = static_cast<FAUSTFLOAT>(0.0);
		fHslider7 = static_cast<FAUSTFLOAT>(0.0);
		fHslider8 = static_cast<FAUSTFLOAT>(0.0);
		fHslider9 = static_cast<FAUSTFLOAT>(0.0);
		fHslider10 = static_cast<FAUSTFLOAT>(0.0);
		fHslider11 = static_cast<FAUSTFLOAT>(0.0);
		fHslider12 = static_cast<FAUSTFLOAT>(0.0);
		fHslider13 = static_cast<FAUSTFLOAT>(0.0);
		fHslider14 = static_cast<FAUSTFLOAT>(0.0);
		fHslider15 = static_cast<FAUSTFLOAT>(0.0);
		fHslider16 = static_cast<FAUSTFLOAT>(0.0);
		fHslider17 = static_cast<FAUSTFLOAT>(0.0);
	}
	
	virtual void instanceClear() {
	}
	
	virtual void init(int sample_rate) {
		classInit(sample_rate);
		instanceInit(sample_rate);
	}
	
	virtual void instanceInit(int sample_rate) {
		instanceConstants(sample_rate);
		instanceResetUserInterface();
		instanceClear();
	}
	
	virtual mydsp* clone() {
		return new mydsp(*this);
	}
	
	virtual int getSampleRate() {
		return fSampleRate;
	}
	
	virtual void buildUserInterface(UI* ui_interface) {
		ui_interface->openVerticalBox("tiny-two");
		ui_interface->addHorizontalSlider("f0/p 0/s 0", &fHslider2, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 0/s 1", &fHslider3, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 0/s 2", &fHslider4, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 0/s 3", &fHslider5, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 0/s 4", &fHslider6, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 0/s 5", &fHslider7, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 0/s 6", &fHslider8, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 0/s 7", &fHslider9, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 1/s 0", &fHslider10, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 1/s 1", &fHslider11, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 1/s 2", &fHslider12, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 1/s 3", &fHslider13, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 1/s 4", &fHslider14, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 1/s 5", &fHslider15, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 1/s 6", &fHslider16, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalSlider("f0/p 1/s 7", &fHslider17, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(127.0), FAUSTFLOAT(1.0));
		ui_interface->addHorizontalBargraph("out", &fHbargraph0, FAUSTFLOAT(0.0), FAUSTFLOAT(1e+05));
		ui_interface->addHorizontalSlider("pattern", &fHslider0, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(1.0), FAUSTFLOAT(1.0));
		ui_interface->declare(&fHslider1, "midi", "songpos");
		ui_interface->addHorizontalSlider("pos", &fHslider1, FAUSTFLOAT(0.0), FAUSTFLOAT(0.0), FAUSTFLOAT(1e+07), FAUSTFLOAT(1.0));
		ui_interface->closeBox();
	}
	
	virtual void compute(int count, FAUSTFLOAT** RESTRICT inputs, FAUSTFLOAT** RESTRICT outputs) {
		FAUSTFLOAT* output0 = outputs[0];
		int iSlow0 = static_cast<int>(static_cast<double>(fHslider1)) % 8;
		int iSlow1 = iSlow0 >= 4;
		int iSlow2 = iSlow0 >= 2;
		int iSlow3 = iSlow0 >= 1;
		int iSlow4 = iSlow0 >= 3;
		int iSlow5 = iSlow0 >= 6;
		int iSlow6 = iSlow0 >= 5;
		int iSlow7 = iSlow0 >= 7;
		fHbargraph0 = static_cast<FAUSTFLOAT>(((static_cast<double>(fHslider0) >= 1.0) ? ((iSlow1) ? ((iSlow5) ? ((iSlow7) ? static_cast<double>(fHslider17) : static_cast<double>(fHslider16)) : ((iSlow6) ? static_cast<double>(fHslider15) : static_cast<double>(fHslider14))) : ((iSlow2) ? ((iSlow4) ? static_cast<double>(fHslider13) : static_cast<double>(fHslider12)) : ((iSlow3) ? static_cast<double>(fHslider11) : static_cast<double>(fHslider10)))) : ((iSlow1) ? ((iSlow5) ? ((iSlow7) ? static_cast<double>(fHslider9) : static_cast<double>(fHslider8)) : ((iSlow6) ? static_cast<double>(fHslider7) : static_cast<double>(fHslider6))) : ((iSlow2) ? ((iSlow4) ? static_cast<double>(fHslider5) : static_cast<double>(fHslider4)) : ((iSlow3) ? static_cast<double>(fHslider3) : static_cast<double>(fHslider2))))));
		double fSlow8 = static_cast<double>(fHbargraph0);
		for (int i0 = 0; i0 < count; i0 = i0 + 1) {
			output0[i0] = static_cast<FAUSTFLOAT>(fSlow8);
		}
	}

};

#endif
