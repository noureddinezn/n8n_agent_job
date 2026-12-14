FROM python:3.13-alpine
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY dreamjob.py rekrute.py indeed.py feeds.py server.py /app/scrapers/
USER 65534:65534
CMD ["python", "-m", "scrapers.server"]
