FROM python:3.12-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr tesseract-ocr-deu antiword procps \
    libreoffice-writer-nogui fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu-core fonts-montserrat fonts-open-sans fonts-lato && rm -rf /var/lib/apt/lists/*
# Hausschriften der Briefköpfe: TTF oder OTF nach schriften/ legen und neu bauen.
COPY schriften.conf /etc/fonts/local.conf
COPY schriften/ /usr/local/share/fonts/
RUN fc-cache -f
COPY textleser.py /textleser.py
USER nobody
ENV HOME=/tmp OMP_THREAD_LIMIT=1
RUN python /textleser.py --pruefen && rm -rf /tmp/*
CMD ["python", "/textleser.py"]
