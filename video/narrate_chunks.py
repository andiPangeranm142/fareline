"""Generate one short narration chunk per process to bound memory."""
import os, sys
for var in list(os.environ):
    if "proxy" in var.lower():
        del os.environ[var]
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
import soundfile as sf
import torch
torch.set_num_threads(1)
from chatterbox.tts import ChatterboxTTS

CHUNKS = {
    "seg3a": "Then the network can die.",
    "seg3b": "The phone signs a fare slip offline.",
    "seg3c": "It binds the route, the zone, the fare, the gate, and a nonce.",
    "seg4a": "At the gate, offline mode cuts every network call.",
    "seg4b": "The validator still checks the signature, the fare table, the caps, and the expiry. Accept.",
    "seg5a": "Show the same slip twice, and the gate rejects it locally.",
    "seg5b": "Tamper with the fare, and the signature breaks.",
    "seg6a": "When signal returns, queued slips settle in one batch.",
    "seg6b": "The vault checks every signature again, and burns each nonce.",
    "seg6c": "It pays the gate through its muxed W address.",
    "seg7a": "The operator reads reconciliation per gate and per route.",
    "seg7b": "Straight from the chain.",
    "seg8a": "No offline magic.",
    "seg8b": "Locked funds, hard caps, and honest limits. FareLine.",
    "seg3c1": "It binds the route and the zone.",
    "seg3c2": "The fare, the gate, and a nonce.",
    "seg6c1": "It pays the gate",
    "seg6c2": "through its muxed W address.",
    "seg8b1": "Locked funds and hard caps.",
    "seg8b2": "Honest limits. FareLine.",
}
name = sys.argv[1]
text = CHUNKS[name]
sample = os.path.expanduser("~/workspace/user/voice-sample-andi-pangeran-maulana.ogg")
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "audio", f"{name}.wav")
model = ChatterboxTTS.from_pretrained(device="cpu")
wav = model.generate(text, audio_prompt_path=sample)
sf.write(out, wav.squeeze(0).numpy(), model.sr)
print(name, f"{sf.info(out).duration:.2f}s")
