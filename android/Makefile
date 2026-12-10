# Makefile do app Android (DescontobomManager)
#
# Uso:
#   make run        # abre o emulador (se preciso), instala e abre o app
#   make restart    # recompila, reinstala e reinicia o app no emulador
#
# Variaveis opcionais:
#   AVD=Pixel_8_API_35   # AVD a usar (padrao: o primeiro de `emulator -list-avds`)

APP_ID   := com.descontobom.manager
ACTIVITY := $(APP_ID)/.MainActivity

# SDK: ANDROID_HOME, ou sdk.dir de local.properties, ou o padrao do macOS
SDK_DIR ?= $(or $(ANDROID_HOME),$(shell sed -n 's/^sdk\.dir=//p' local.properties 2>/dev/null),$(HOME)/Library/Android/sdk)
ADB      := $(SDK_DIR)/platform-tools/adb
EMULATOR := $(SDK_DIR)/emulator/emulator
AVD      ?= $(shell $(EMULATOR) -list-avds 2>/dev/null | head -n 1)

.PHONY: run restart emulator build install start stop logs logs-all logs-errors

## run: sobe o emulador (se nao houver um ligado), instala e abre o app
run: emulator install start

## restart: recompila, reinstala e reinicia o app no emulador
restart: emulator stop install start

## emulator: garante que um emulador esteja ligado e com o boot completo
emulator:
	@if ! $(ADB) devices | grep -q 'emulator-.*device$$'; then \
		if [ -z "$(AVD)" ]; then echo "Nenhum AVD encontrado. Crie um no Android Studio ou com avdmanager."; exit 1; fi; \
		echo "Abrindo emulador $(AVD)..."; \
		nohup $(EMULATOR) -avd $(AVD) -no-boot-anim >/tmp/emulator-$(AVD).log 2>&1 & \
	fi
	@$(ADB) wait-for-device
	@until [ "$$($(ADB) shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do sleep 2; done
	@echo "Emulador pronto."

## build: compila o APK de debug
build:
	./gradlew :app:assembleDebug

## install: compila e instala o APK de debug (mantem os dados do app)
install:
	./gradlew :app:installDebug

## start: abre o app
start:
	$(ADB) shell am start -n $(ACTIVITY)

## stop: fecha o app
stop:
	-$(ADB) shell am force-stop $(APP_ID)

## logs: acompanha o logcat so do app (espera o app abrir se ainda nao estiver rodando)
logs:
	@echo "Aguardando o app $(APP_ID)... (Ctrl+C para sair)"
	@until PID=$$($(ADB) shell pidof -s $(APP_ID) 2>/dev/null | tr -d '\r'); [ -n "$$PID" ]; do sleep 1; done; \
		$(ADB) logcat --pid=$$PID -v time

## logs-errors: so avisos e erros do app (nivel W ou superior)
logs-errors:
	@until PID=$$($(ADB) shell pidof -s $(APP_ID) 2>/dev/null | tr -d '\r'); [ -n "$$PID" ]; do sleep 1; done; \
		$(ADB) logcat --pid=$$PID -v time '*:W'

## logs-all: logcat completo do dispositivo (inclui crashes que matam o app)
logs-all:
	$(ADB) logcat -v time
