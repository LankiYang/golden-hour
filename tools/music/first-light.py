"""First Light / 破晓. Run at repository root with numpy, scipy and lameenc."""
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
import lameenc
from pathlib import Path

SR, BEAT = 32000, 60 / 128
N = int(128 * BEAT * SR)
rng = np.random.default_rng(5426)
mix = np.zeros((N, 2))
send = np.zeros_like(mix)
tau = np.pi * 2

def time(seconds):
    return np.arange(int(seconds * SR)) / SR

def filt(x, hz, kind='lowpass'):
    return sosfilt(butter(2, hz, kind, fs=SR, output='sos'), x)

def noise(t, low, high):
    x = filt(rng.normal(size=len(t)), [low, high], 'bandpass')
    return x / x.std()

def add(beat, x, level, pan=0, wet=.25):
    offset = round(beat * SR * BEAT) % N
    stereo = (x * level)[:,None] * np.sqrt([1-pan,1+pan])
    end = min(N-offset,len(x))
    for bus, gain in [(mix,1),(send,wet)]:
        bus[offset:offset+end] += stereo[:end] * gain
        if end < len(x):
            bus[:len(x)-end] += stereo[end:] * gain

def tone(start, midi, beats, volume, voice, pan=0):
    # Attack, release, ensemble size, cutoff, detuning, room send.
    a,r,count,cut,cents,wet = {
        'bow': (.016,.135,4,2450,11,.32),
        'strings': (.24,.55,6,2200,16,.55),
        'horn': (.068,.37,5,1580,9,.46),
        'bass': (.009,.14,2,360,4,.06),
        'bell': (.003,.65,2,3350,5,.55),
    }[voice]
    hold = beats * BEAT
    t = time(hold+r)
    env = (1-np.exp(-3*t/a))*np.maximum(0,1-np.maximum(t-hold,0)/r)**2
    f = 440*2**((midi-69)/12)
    if voice=='bow':
        env *= np.exp(-6.5*t)
    for i in range(count):
        spread = i*2/(count-1)-1
        phase = f*2**((spread*cents+rng.uniform(-1,1))/1200)*t
        phase += .055*np.sin(tau*rng.uniform(4.4,5.5)*t+rng.uniform(0,tau))*np.minimum(t*2,1)
        if voice=='horn':
            phase += f*.0018*np.exp(-28*t)
        if voice!='bass':
            phase += rng.random()
        s = np.sin(tau*phase)
        if voice=='bell':
            sig = (s+.45*np.sin(phase*tau*2.01)+.16*np.sin(phase*tau*4.08))*np.exp(-3.1*t)
        elif voice=='bass':
            sig = np.tanh(1.35*s+.38*np.sin(tau*2*phase)+.24*np.sin(tau*3*phase))
        elif voice=='horn':
            # Asymmetric soft clipping brings the upper partials out on swells.
            swell = .62+.38*np.minimum(t/.26,1)
            sig = np.tanh((s+.32*np.sin(2*tau*phase))*swell*2.6)+.32*(phase%1-.5)
        else:
            sig = (phase%1-.5)*2+.22*s
        add(start+rng.uniform(0,.018),filt(sig*env,cut),volume/count**.55,
            pan+spread*(.09 if voice=='bass' else .43),wet)

def drum(b, base, amp, pan=0):
    t = time(1.7)
    pitch = base*t+2.9*(1-np.exp(-t*34))+.75*(1-np.exp(-t*210))
    x = np.sin(tau*pitch)+.45*np.sin(tau*1.53*pitch)*np.exp(-7*t)
    x += .31*noise(t,100,1250)*np.exp(-14*t)+.32*noise(t,800,4700)*np.exp(-60*t)
    add(b,np.tanh(1.45*x)*np.exp(-t*base/13)*(1-np.exp(-900*t)),amp,pan,.24)

def snare(b, amp, pan=0):
    t = time(.58)
    skin = np.sin(tau*(173*t+.73*(1-np.exp(-65*t))))
    add(b,(skin*np.exp(-17*t)+noise(t,600,8400)*np.exp(-13*t))*(1-np.exp(-1400*t)),amp,pan,.53)

def wash(b, length, amp, reverse=False):
    t = time(length*BEAT)
    for side in [-.63,.63]:
        x = noise(t,2800,11800)*np.exp(-5*t/t[-1])*(1-np.exp(-190*t))
        add(b-length if reverse else b,x[::-1] if reverse else x,amp,side,.4)

# Bass, fifth/third, inner voice, top voice. D minor with a suspended turnaround.
chords = {
    'd':(38,45,53,64), 'b':(34,41,50,57), 'f':(29,41,48,57),
    'c':(36,43,52,62), 'g':(31,43,50,58), 'a':(33,40,49,55),
}
form = 'ddbbdgca'+'dbfcdbga'+'bbccddga'+'dbfcdbga'
theme = [
    [(0,62,1.4),(1.5,65,.4),(2,69,1.8)],[(0,70,2.5),(2.75,69,.45),(3.25,65,.7)],
    [(0,60,.8),(1,65,1.35),(2.5,69,.4),(3,72,1)],[(0,67,2.3),(2.5,64,.5),(3,60,.75)],
    [(0,62,1),(1,69,.9),(2,74,1.9)],[(0,72,.7),(1,70,1.35),(2.5,69,.45),(3,65,.95)],
    [(0,67,1.45),(1.5,70,.4),(2,74,1.85)],[(0,73,1.35),(1.5,69,.45),(2,64,.8),(3,61,.6)]
]
for bar,key in enumerate(form):
    b = bar*4
    root, fifth, inner, top = chords[key]
    full = bar in range(8,16) or bar>=24
    breakbeat = 16<=bar<20
    stop = 3 if bar in [7,15,23,31] else 4
    for i,note in enumerate([root+12,inner,top]):
        tone(b,note,stop-.15,.117 if full else .092,'strings',[-.22,.29,.1][i])
    tone(b,root,stop-.2,.197,'bass')
    if not breakbeat:
        # 3+3+2 accents, answered by upper strings on the offbeats.
        for i in range(stop*4):
            accent = i%8 in [0,3,6]
            if i%2 and not accent and not full: continue
            n = [root+12,fifth+12,root+12,inner,fifth,root+12,fifth+12,inner][i%8]
            tone(b+i/4,n,.20,.25 if accent else .145,'bow',-.25)
            if full and i%2:
                tone(b+i/4,[inner+12,top,inner+12,fifth+12][(i//2)%4],.18,.108,'bow',.39)
        for at in [0,1.5,2.75] if full else [0,2.5]:
            drum(b+at,49,.56 if at==0 else .37)
        for i,at in enumerate([.75,1.75,2.5,3.5] if full else [.75,3.5]):
            if at<stop: drum(b+at,86+i%2*29,.24,(-1)**i*.4)
        if bar>=4:
            for at in ([1,3] if full else [2]):
                if at<stop:
                    snare(b+at,.235)
                    snare(b+at+.037,.12,-.4)
            for i in range(stop*2):
                wash(b+i*.5,.32,.026 if i%2 else .014)
    if full:
        for at,n,dur in theme[bar%8]:
            tone(b+at,n-12,dur,.255,'horn',-.08)
            tone(b+at,n,dur,.125,'horn',.16)
            if bar>=24: tone(b+at,n+12,dur,.09,'strings',.2)
    elif breakbeat:
        for i,n in enumerate([inner+12,top+12,fifth+24]):
            tone(b+i*1.5,n,.9,.116,'bell',(-1)**i*.35)
    else:
        for at in [0,1.5] if bar%2==0 else [0]:
            tone(b+at,root+12,1.1 if at else 1.45,.245,'horn')
            tone(b+at,fifth,.84,.153,'horn')
    if bar%4==0:
        wash(b,5,.094)
        drum(b,39,.49)
        t=time(3.8)
        add(b,noise(t,55,480)*np.exp(-1.55*t)*np.minimum(40*t,1),.19,0,.74)
    if bar in [3,7,15,19,23,31]:
        wash(b+4,3,.092,True)
        for i in range(8):
            snare(b+2+i*.25,.035+.017*i,(-1)**i*.35)
        if bar!=31: drum(b+3.5,76,.36)
    elif bar%4==3:
        for i in range(4): drum(b+3+i*.25,125-19*i,.19+i*.045,(i-2)*.28)

# Stereo hall, with tails folded into the next pass for a seamless loop.
for ch in range(2):
    t=time(2.8)
    ir = noise(t,140,5300)*np.exp(-2.65*t)*np.clip((t-.023)*45,0,1)
    ir /= np.linalg.norm(ir)
    tail = fftconvolve(send[:,ch],ir)
    mix[:,ch] += tail[:N]
    mix[:len(tail)-N,ch] += tail[N:]
    mix[:,ch] = filt(mix[:,ch],29,'highpass')
mix = .91*np.tanh(mix*.86)
print('duration',N/SR,'peak',abs(mix).max(),'rms',np.sqrt(np.mean(mix**2)))
enc=lameenc.Encoder()
enc.set_in_sample_rate(SR)
enc.set_channels(2)
enc.set_bit_rate(128)
enc.set_quality(2)
# Guards allow the player to skip encoder priming without cutting off the room.
pcm = np.vstack([mix[-3200:],mix,mix[:3200]])
Path('assets/first-light.mp3').write_bytes(enc.encode((pcm*32767).astype('<i2').tobytes())+enc.flush())
