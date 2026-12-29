FROM ubuntu:22.04

# Install system dependencies
RUN apt-get update && apt-get install -y \
    curl \
    git \
    unzip \
    xz-utils \
    zip \
    libglu1-mesa \
    python3 \
    python3-pip \
    && rm -rf /var/lib/apt/lists/*

# Install Flutter
RUN git clone https://github.com/flutter/flutter.git /flutter
ENV PATH="/flutter/bin:${PATH}"

# Enable Flutter web
RUN flutter config --enable-web

# Set working directory
WORKDIR /app

# Copy only the Flutter app and the shared release tooling.
COPY pubspec.yaml pubspec.lock ./
COPY lib/ lib/
COPY assets/ assets/
COPY web/ web/
COPY scripts/build_web_release.sh scripts/finalize_web_release.py scripts/standalone_labels.py scripts/

# Get Flutter dependencies
RUN flutter pub get

# Match the project binding and finalization of scripts/firebase_deploy_all.sh.
ARG HAUAU_PROJECT=hauau-dev
RUN case "$HAUAU_PROJECT" in \
      hauau-dev) target=lib/main.dart; ads=true ;; \
      hauau-prod) target=lib/main_prod.dart; ads=false ;; \
      *) exit 2 ;; \
    esac && sh scripts/build_web_release.sh build/web --no-pub -t "$target" \
      "--dart-define=HAUAU_GRAVITY_TEST_ADS=$ads"

# Copy and install Python requirements
COPY backend/requirements.txt /app/backend/
RUN pip3 install -r /app/backend/requirements.txt

# Copy backend
COPY backend/avatar_backend.py /app/backend/

# Expose port
EXPOSE 4202

# Start both Flutter web server and Python backend
CMD ["sh", "-c", "cd /app && python3 -m http.server 4202 --directory build/web & cd /app/backend && python3 avatar_backend.py"]
