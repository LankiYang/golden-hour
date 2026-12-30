FROM node:22-alpine AS content
WORKDIR /src
COPY tools/field-assets.mjs ./tools/
COPY content/cordon-field/1 ./content/cordon-field/1
RUN node tools/field-assets.mjs restore

# Select the same map versions for the Go embed and the files served from disk.
COPY package.json ./
COPY tools/map-bundles.mjs ./tools/
COPY client ./client
COPY assets/maps ./assets/maps
COPY assets/models ./assets/models
RUN node --input-type=module -e 'import { cpSync } from "node:fs"; \
    import { mapPublicFiles } from "./tools/map-bundles.mjs"; \
    import { MODEL_WEAPONS } from "./client/weapon-catalog.js"; \
    const files = await mapPublicFiles("."); files.push("assets/models/hotel-operator.glb"); \
    for (const { model } of MODEL_WEAPONS) files.push("assets/models/" + model.file); \
    for (const file of files) cpSync(file, "release/" + file);'
RUN mkdir -p release/.local && mv .local/cordon release/.local/cordon

FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/server ./cmd/server
COPY internal ./internal
COPY assets/embed.go ./assets/
COPY assets/training/catalog.json ./assets/training/
COPY --from=content /src/release/assets/maps ./assets/maps
RUN CGO_ENABLED=0 go build -buildvcs=false -trimpath -o /server ./cmd/server

FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=build /server /server
COPY --chown=65532:65532 index.html renderer.html training.html i18n-zh.js ./
COPY --chown=65532:65532 dist/game.js ./dist/
COPY --chown=65532:65532 client ./client
COPY --chown=65532:65532 assets/first-light.mp3 assets/armoury.json assets/grips.json assets/operators.bin \
    assets/startup-pack.bin assets/hotel-wood-color.webp assets/hotel-wood-surface.webp assets/lobby-apron.webp ./assets/
COPY --chown=65532:65532 assets/training/solo.bin assets/training/field.bin assets/training/wasm_exec.js assets/training/GO-LICENSE.txt ./assets/training/
COPY --from=content --chown=65532:65532 /src/release/ ./
COPY --chown=65532:65532 docs/design/grayharbor/balance.json ./docs/design/grayharbor/
EXPOSE 8443/tcp 8443/udp 8444/udp
ENTRYPOINT ["/server"]
CMD ["-http-addr="]
