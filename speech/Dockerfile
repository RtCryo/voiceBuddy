# The speech service of voiceBuddy (openspec: server-speech): Parakeet hears, Pokka speaks, without internet.
# See docs/server-speech.md. A file with a wrong checksum stops the build.
FROM python:3.13.18-slim-trixie@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS models
WORKDIR /build
COPY fetch.py models.json ./
RUN python fetch.py /models

FROM python:3.13.18-slim-trixie@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS engines
WORKDIR /build
COPY requirements.txt ./
RUN pip install --no-cache-dir --no-compile --no-deps --require-hashes --only-binary :all: --target /engines -r requirements.txt
# Pokka's Python layer is not used: only its engine and its license stay.
RUN find /engines/pokka -mindepth 1 -maxdepth 1 ! -name '_native*' -exec rm -r {} + && rm -r /engines/pokka_rs /engines/bin \
  && mkdir /licenses && cd /engines && for package in *.dist-info; do \
       if [ -d "$package/licenses" ]; then cp -r "$package/licenses" "/licenses/${package%.dist-info}"; fi; done \
  && test -f /licenses/pokka_tts-*/LICENSE && test -f /licenses/sherpa_onnx-*/LICENSE && test -f /licenses/numpy-*/LICENSE.txt

FROM python:3.13.18-slim-trixie@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f
WORKDIR /app
ENV PYTHONPATH=/engines PYTHONDONTWRITEBYTECODE=1
COPY --from=models /models /models
COPY --from=engines /engines /engines
COPY --from=engines /licenses /licenses
COPY NOTICE.md /licenses/
COPY service service
ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.source="https://github.com/RtCryo/voiceBuddy" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION"
USER 1000:1000
EXPOSE 8080
CMD ["python", "-m", "service"]
