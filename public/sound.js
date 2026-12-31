const audio = new AudioContext();
const buffers = {};
for(const name of ["move", "capture", "end"]){
    fetch(`/sounds/${name}.wav`)
        .then(response => response.arrayBuffer())
        .then(data => audio.decodeAudioData(data))
        .then(buffer => buffers[name] = buffer)
        .catch(() => {}); // a missing sound must not break the game
}

// Browsers only allow sound after the user has touched the page.
for(const type of ["pointerdown", "pointerup", "keydown"]) document.addEventListener(type, () => audio.resume());

export function playSound(name, volume, delay = 0){
    if(volume === 0 || audio.state !== "running" || !buffers[name]) return;
    const source = audio.createBufferSource();
    source.buffer = buffers[name];
    // Tiny pitch changes, so repeated moves don't sound like a machine.
    if(name !== "end") source.playbackRate.value = .97 + Math.random() * .06;
    const gain = audio.createGain();
    gain.gain.value = volume ** 2; // the ear hears this as an even slider
    source.connect(gain).connect(audio.destination);
    source.start(audio.currentTime + delay);
}
