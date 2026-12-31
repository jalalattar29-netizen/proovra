FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer libreoffice-calc libreoffice-impress fonts-liberation2 fonts-dejavu-core fonts-noto-core poppler-utils python3 && rm -rf /var/lib/apt/lists/*
COPY render.py server.py /
RUN mkdir /ipc && chown 65534:65534 /ipc
USER 65534:65534
WORKDIR /tmp
ENV HOME=/tmp LANG=C.UTF-8
ENTRYPOINT ["python3","/server.py"]
