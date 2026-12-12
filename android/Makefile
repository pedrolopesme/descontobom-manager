# Makefile do app Android (DescontobomManager)
#
# Rode `make` (ou `make help`) para ver todos os alvos.
#
# Variaveis opcionais:
#   AVD=Pixel_8_API_35   # AVD a usar (padrao: o primeiro de `emulator -list-avds`)
#   SERIAL=R5CT123ABC    # aparelho-alvo (id de `adb devices`); padrao: o emulador.
#                        # Com varios aparelhos conectados, sempre vale um so.
#
# Convencao do help: cada alvo documentado tem uma linha `## alvo: descricao`
# logo acima dele, e `##@ Titulo` abre um novo grupo.

APP_ID   := com.descontobom.manager
ACTIVITY := $(APP_ID)/.MainActivity

# SDK: ANDROID_HOME, ou sdk.dir de local.properties, ou o padrao do macOS
SDK_DIR ?= $(or $(ANDROID_HOME),$(shell sed -n 's/^sdk\.dir=//p' local.properties 2>/dev/null),$(HOME)/Library/Android/sdk)
ADB      := $(SDK_DIR)/platform-tools/adb
EMULATOR := $(SDK_DIR)/emulator/emulator
AVD      ?= $(shell $(EMULATOR) -list-avds 2>/dev/null | head -n 1)
# Aparelho-alvo, resolvido na hora de rodar (dentro do shell): SERIAL se informado,
# senao o primeiro emulador ligado. Assim nunca cai em "more than one device/emulator",
# nem com um celular conectado junto ou com mais de um emulador aberto.
SERIAL   ?=
PICK      = $(if $(SERIAL),$(SERIAL),$$($(ADB) devices | awk '/^emulator-/ {print $$1; exit}'))
TARGET    = T=$(PICK); [ -n "$$T" ] || { echo "Nenhum aparelho-alvo. Rode 'make emulator' ou passe SERIAL=id (veja 'adb devices')."; exit 1; };
ADBT      = $(ADB) -s "$$T"

.DEFAULT_GOAL := help
.PHONY: help run restart emulator build install start stop logs logs-all logs-errors

##@ Dia a dia


## run: sobe o emulador (se nao houver um ligado), instala e abre o app
run: emulator install start

## restart: recompila, reinstala e reinicia o app no emulador
restart: emulator stop install start


##@ Passo a passo

## emulator: garante que o aparelho-alvo (emulador, ou SERIAL=) esteja ligado e com o boot completo
emulator:
ifeq ($(SERIAL),)
	@if ! $(ADB) devices | grep -q '^emulator-'; then \
		if [ -z "$(AVD)" ]; then echo "Nenhum AVD encontrado. Crie um no Android Studio ou com avdmanager."; exit 1; fi; \
		echo "Abrindo emulador $(AVD)..."; \
		nohup $(EMULATOR) -avd $(AVD) -no-boot-anim >/tmp/emulator-$(AVD).log 2>&1 & \
	fi
	@until $(ADB) devices | grep -q '^emulator-'; do sleep 1; done
endif
	@$(TARGET) \
		$(ADBT) wait-for-device; \
		until [ "$$($(ADBT) shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do sleep 2; done; \
		echo "Pronto: $$T"; \
		N=$$($(ADB) devices | grep -c '^emulator-'); \
		[ -z "$(SERIAL)" ] && [ "$$N" -gt 1 ] && echo "Aviso: $$N emuladores abertos; usando $$T (feche os outros ou passe SERIAL=id)." || true

## build: compila o APK de debug
build:
	./gradlew :app:assembleDebug

## install: compila e instala o APK de debug (mantem os dados do app)
install:
	@$(TARGET) echo "Instalando em $$T"; ANDROID_SERIAL=$$T ./gradlew :app:installDebug

## start: abre o app
start:
	@$(TARGET) $(ADBT) shell am start -n $(ACTIVITY)

## stop: fecha o app
stop:
	-@$(TARGET) $(ADBT) shell am force-stop $(APP_ID)


##@ Logs

## logs: acompanha o logcat so do app (espera o app abrir se ainda nao estiver rodando)
logs:
	@echo "Aguardando o app $(APP_ID)... (Ctrl+C para sair)"
	@$(TARGET) until PID=$$($(ADBT) shell pidof -s $(APP_ID) 2>/dev/null | tr -d '\r'); [ -n "$$PID" ]; do sleep 1; done; \
		$(ADBT) logcat --pid=$$PID -v time

## logs-errors: so avisos e erros do app (nivel W ou superior)
logs-errors:
	@$(TARGET) until PID=$$($(ADBT) shell pidof -s $(APP_ID) 2>/dev/null | tr -d '\r'); [ -n "$$PID" ]; do sleep 1; done; \
		$(ADBT) logcat --pid=$$PID -v time '*:W'

## logs-all: logcat completo do dispositivo (inclui crashes que matam o app)
logs-all:
	@$(TARGET) $(ADBT) logcat -v time

##@ Ajuda

## help: mostra esta ajuda (e o alvo padrao)
help:
	@if [ -t 1 ] && [ -z "$$NO_COLOR" ]; then \
		R=$$(printf '\033[0m'); B=$$(printf '\033[1m'); D=$$(printf '\033[2m'); C=$$(printf '\033[36m'); Y=$$(printf '\033[33m'); P=$$(printf '\033[35m'); \
	else R=; B=; D=; C=; Y=; P=; fi; \
	printf '\n  %s◉ DescontoBom Manager%s %s· app Android%s\n' "$$P$$B" "$$R" "$$D" "$$R"; \
	printf '  %sUso:%s make %s<alvo>%s [AVD=nome] [SERIAL=id]\n' "$$B" "$$R" "$$C" "$$R"; \
	awk -v C="$$C" -v B="$$B" -v R="$$R" -v D="$$D" ' \
		/^##@ / { printf "\n  %s%s%s\n", B, substr($$0, 5), R; next } \
		/^## [a-z][a-z-]*:/ { i = index($$0, ":"); printf "    %s%-12s%s %s\n", C, substr($$0, 4, i - 4), R, substr($$0, i + 2) } \
	' $(MAKEFILE_LIST); \
	printf '\n  %sAmbiente%s\n' "$$B" "$$R"; \
	printf '    %-12s %s%s%s\n' "app" "$$Y" "$(APP_ID)" "$$R"; \
	printf '    %-12s %s%s%s\n' "SDK_DIR" "$$Y" "$(SDK_DIR)" "$$R"; \
	printf '    %-12s %s%s%s %s(padrao: o primeiro AVD; troque com AVD=nome)%s\n' "AVD" "$$Y" "$(or $(AVD),nenhum encontrado)" "$$R" "$$D" "$$R"; \
	printf '    %-12s %s%s%s %s(padrao: o emulador; use SERIAL=id para um celular)%s\n' "alvo" "$$Y" "$(if $(SERIAL),$(SERIAL),primeiro emulador ligado)" "$$R" "$$D" "$$R"; \
	printf '\n  %sExemplos%s\n' "$$B" "$$R"; \
	printf '    %smake run%s                      %s# primeira vez: sobe o emulador e abre o app%s\n' "$$C" "$$R" "$$D" "$$R"; \
	printf '    %smake restart%s                  %s# depois de mexer no codigo%s\n' "$$C" "$$R" "$$D" "$$R"; \
	printf '    %smake run AVD=Pixel_8_API_35%s   %s# escolhe o emulador%s\n' "$$C" "$$R" "$$D" "$$R"; \
	printf '    %smake restart SERIAL=R5CT123%s   %s# usa o celular (veja o id em adb devices)%s\n\n' "$$C" "$$R" "$$D" "$$R"
