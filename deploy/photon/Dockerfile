# Photon geocoder (github.com/komoot/photon), official release jar on a Java 21 runtime.
# komoot publishes no Docker image, so this wraps the release jar. The database is not baked
# in: it lives in ./data/photon/photon_data on the host (scripts/fetch-data.sh fetches it).
FROM eclipse-temurin:21-jre
ARG PHOTON_VERSION=1.3.0
RUN apt-get update && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL -o /opt/photon.jar "https://github.com/komoot/photon/releases/download/${PHOTON_VERSION}/photon-${PHOTON_VERSION}.jar" \
 && useradd --system --uid 2322 --home /photon photon
# The host folder ./data/photon must belong to uid 2322 (scripts/fetch-data.sh does this).
USER photon
WORKDIR /photon
EXPOSE 2322
# JAVA_OPTS sets the heap (PHOTON_HEAP in .env). Extra serve flags go in PHOTON_ARGS.
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /opt/photon.jar serve -data-dir /photon -listen-ip 0.0.0.0 -listen-port 2322 -max-results 20 -max-reverse-results 5 $PHOTON_ARGS"]
