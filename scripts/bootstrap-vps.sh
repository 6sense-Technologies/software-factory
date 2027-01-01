#!/usr/bin/env bash
set -euo pipefail

socket=/var/run/docker.sock
sandbox_image=factory-sandbox:node22
sandbox_dir=${1:-}

run_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif sudo -n true >/dev/null 2>&1; then
    sudo -n "$@"
  else
    echo "jenkins-deploy needs passwordless sudo to install Docker and start docker.service" >&2
    exit 1
  fi
}

if ! command -v docker >/dev/null 2>&1; then
  if ! command -v apt-get >/dev/null 2>&1; then
    echo "docker is not installed and apt-get is unavailable" >&2
    exit 1
  fi
  echo "Installing Docker"
  run_root apt-get update
  run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-plugin
fi

if [ -e "$socket" ] && [ ! -S "$socket" ]; then
  echo "$socket exists but is not a socket. Remove the path and rerun deploy." >&2
  exit 1
fi

if [ ! -S "$socket" ]; then
  echo "Starting docker.service"
  run_root systemctl enable --now docker
fi

for _ in 1 2 3 4 5; do
  if [ -S "$socket" ]; then
    break
  fi
  sleep 1
done

if [ ! -S "$socket" ]; then
  echo "Docker socket $socket is still missing" >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "jenkins-deploy cannot talk to $socket. Add that user to the docker group." >&2
  exit 1
fi

if [ -z "$sandbox_dir" ] || [ ! -f "$sandbox_dir/Containerfile" ]; then
  echo "sandbox Containerfile is missing" >&2
  exit 1
fi

sandbox_hash=$(sha256sum "$sandbox_dir/Containerfile" | awk '{print $1}')
stamp="${HOME}/.factory-sandbox-node22.sha256"
need_build=0
if ! docker image inspect "$sandbox_image" >/dev/null 2>&1; then
  need_build=1
elif [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$sandbox_hash" ]; then
  need_build=1
fi

if [ "$need_build" -eq 1 ]; then
  echo "Building $sandbox_image"
  docker build -t "$sandbox_image" -f "$sandbox_dir/Containerfile" "$sandbox_dir"
  printf '%s\n' "$sandbox_hash" > "$stamp"
fi

docker image inspect "$sandbox_image" >/dev/null
echo "VPS bootstrap ok"
