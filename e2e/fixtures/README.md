`silent-motion.webm` is the repository's synthetic moving 320×180 VP8 sample with its audio stream removed, not re-encoded. To reproduce:
```sh
ffmpeg -i test/fixtures/black-left.webm -map 0:v:0 -c:v copy -an e2e/fixtures/silent-motion.webm
```
The two-stage browser probe uses a real DSH Web profile and only a loopback model fixture.
