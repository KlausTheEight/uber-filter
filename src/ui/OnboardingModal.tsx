import React, {useEffect, useRef, useState} from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {AppSettings} from '../domain/types';

export interface OnboardingModalProps {
  visible: boolean;
  appName: string;
  settings: AppSettings;
  serviceConnected: boolean;
  notificationListenerEnabled: boolean;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
  onOpenAppDetails: () => void;
  onOpenAccessibility: () => void;
  onOpenNotifications: () => void;
  onOpenBatterySettings: () => void;
  onRefreshPermissions: () => void;
  onComplete: () => void;
}

export function shouldAutoShowOnboarding(params: {
  showOnboarding: boolean;
  storageHydrated: boolean;
  onboardingCompleted?: boolean;
}): boolean {
  return (
    params.showOnboarding &&
    params.storageHydrated &&
    params.onboardingCompleted !== true
  );
}

function formatClp(value: number): string {
  return `$${Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function OnboardingModal({
  visible,
  appName,
  settings,
  serviceConnected,
  notificationListenerEnabled,
  onUpdateSettings,
  onOpenAppDetails,
  onOpenAccessibility,
  onOpenNotifications,
  onOpenBatterySettings,
  onRefreshPermissions,
  onComplete,
}: OnboardingModalProps): React.JSX.Element {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const wasVisibleRef = useRef<boolean>(false);
  const refreshRef = useRef(onRefreshPermissions);
  refreshRef.current = onRefreshPermissions;

  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setStep(1);
      refreshRef.current();
    }
    wasVisibleRef.current = visible;
  }, [visible]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={onComplete}>
      {visible ? (
        <View style={styles.root}>
          {/* Cabecera y progreso */}
          <View style={styles.topBar}>
            <Text style={styles.stepPill}>Paso {step} de 3</Text>
            <TouchableOpacity onPress={onComplete}>
              <Text style={styles.skipText}>Omitir</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                {width: step === 1 ? '33%' : step === 2 ? '66%' : '100%'},
              ]}
            />
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}>
            {step === 1 && (
              <View>
                <Text style={styles.title}>Bienvenido a {appName}</Text>
                <Text style={styles.subtitle}>
                  Evalúa solicitudes de Uber Driver en tiempo real con un
                  semáforo flotante sobre la pantalla.
                </Text>

                <View style={styles.infoCard}>
                  <Text style={styles.infoBullet}>
                    • 100% sin internet: todo se calcula en tu teléfono, sin
                    servidores ni cuentas.
                  </Text>
                  <Text style={styles.infoBullet}>
                    • Te muestra tarifa por km, proyección por hora y duración
                    (S / M / L) al instante.
                  </Text>
                  <Text style={styles.infoBullet}>
                    • Auto-rechazo parte apagado y en modo seguro (Dry-Run) para
                    que pruebes tranquilo.
                  </Text>
                </View>

                <Text style={styles.sectionLabel}>
                  Define tus referencias iniciales
                </Text>

                <View style={styles.settingCard}>
                  <View style={styles.settingRow}>
                    <View style={styles.settingTextWrap}>
                      <Text style={styles.settingTitle}>
                        Tarifa mínima ($/km)
                      </Text>
                      <Text style={styles.settingHint}>
                        Verde desde {formatClp(settings.minRateClpPerKm)}/km
                      </Text>
                    </View>
                    <View style={styles.stepper}>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          onUpdateSettings({
                            minRateClpPerKm: Math.max(
                              200,
                              settings.minRateClpPerKm - 50,
                            ),
                          })
                        }>
                        <Text style={styles.stepBtnText}>-50</Text>
                      </TouchableOpacity>
                      <Text style={styles.stepVal}>
                        ${settings.minRateClpPerKm}
                      </Text>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          onUpdateSettings({
                            minRateClpPerKm: settings.minRateClpPerKm + 50,
                          })
                        }>
                        <Text style={styles.stepBtnText}>+50</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.divider} />

                  <View style={styles.settingRow}>
                    <View style={styles.settingTextWrap}>
                      <Text style={styles.settingTitle}>
                        Referencia por hora ($/h)
                      </Text>
                      <Text style={styles.settingHint}>
                        Informativo para detectar tacos
                      </Text>
                    </View>
                    <View style={styles.stepper}>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          onUpdateSettings({
                            minRateClpPerHour: Math.max(
                              5000,
                              settings.minRateClpPerHour - 1000,
                            ),
                          })
                        }>
                        <Text style={styles.stepBtnText}>-1k</Text>
                      </TouchableOpacity>
                      <Text style={styles.stepVal}>
                        ${Math.round(settings.minRateClpPerHour / 1000)}k
                      </Text>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          onUpdateSettings({
                            minRateClpPerHour: Math.min(
                              30000,
                              settings.minRateClpPerHour + 1000,
                            ),
                          })
                        }>
                        <Text style={styles.stepBtnText}>+1k</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              </View>
            )}

            {step === 2 && (
              <View>
                <View style={styles.statusHeaderRow}>
                  <Text style={styles.title}>Activar Accesibilidad</Text>
                  <View
                    style={[
                      styles.badge,
                      serviceConnected ? styles.badgeOn : styles.badgeOff,
                    ]}>
                    <Text style={styles.badgeText}>
                      {serviceConnected ? 'ACTIVO' : 'PENDIENTE'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.subtitle}>
                  Necesario para leer la tarjeta de viaje y mostrar el semáforo
                  encima de Uber Driver.
                </Text>

                {/* Aviso Android 13-16 Sideloading */}
                <View style={styles.warningCard}>
                  <Text style={styles.warningTitle}>
                    Importante en Android 13 a 16 (APK directo)
                  </Text>
                  <Text style={styles.warningText}>
                    Si Android te muestra el interruptor bloqueado con el aviso
                    "Ajuste restringido", haz esto una sola vez:
                  </Text>
                  <Text style={styles.warningStep}>
                    1. Toca "Abrir Info de la app" abajo.
                  </Text>
                  <Text style={styles.warningStep}>
                    2. Toca los 3 puntos (⋮) arriba a la derecha.
                  </Text>
                  <Text style={styles.warningStep}>
                    3. Elige "Permitir ajustes restringidos".
                  </Text>
                  <TouchableOpacity
                    style={styles.secondaryActionBtn}
                    onPress={onOpenAppDetails}>
                    <Text style={styles.secondaryActionText}>
                      1. Abrir Info de la app (⋮)
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.infoCard}>
                  <Text style={styles.infoTitle}>
                    Luego activa el servicio:
                  </Text>
                  <Text style={styles.infoBullet}>
                    • Entra a Apps instaladas → "{appName} · Lector de Ofertas"
                    y actívalo.
                  </Text>
                  <TouchableOpacity
                    style={styles.primaryActionBtn}
                    onPress={onOpenAccessibility}>
                    <Text style={styles.primaryActionText}>
                      2. Abrir Accesibilidad
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {step === 3 && (
              <View>
                <Text style={styles.title}>Últimos 2 ajustes (opcionales)</Text>
                <Text style={styles.subtitle}>
                  Mejoran la estabilidad en ruta y muestran los mensajes de tus
                  pasajeros sobre Waze o Maps.
                </Text>

                <View style={styles.infoCard}>
                  <View style={styles.cardHeaderRow}>
                    <Text style={styles.infoTitle}>Avisos de chat Uber</Text>
                    <View
                      style={[
                        styles.badge,
                        notificationListenerEnabled
                          ? styles.badgeOn
                          : styles.badgeOff,
                      ]}>
                      <Text style={styles.badgeText}>
                        {notificationListenerEnabled ? 'ACTIVO' : 'OPCIONAL'}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.infoBullet}>
                    Muestra una tarjeta persistente cuando el pasajero te
                    escribe o cambia un dato del viaje.
                  </Text>
                  <TouchableOpacity
                    style={styles.primaryActionBtn}
                    onPress={onOpenNotifications}>
                    <Text style={styles.primaryActionText}>
                      Abrir Acceso a Notificaciones
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.infoCard}>
                  <Text style={styles.infoTitle}>
                    Evitar cierre en segundo plano
                  </Text>
                  <Text style={styles.infoBullet}>
                    En Xiaomi, Redmi, Poco y Samsung conviene dejar {appName} en
                    Batería → "Sin restricciones" para que Android no pause el
                    semáforo durante el turno.
                  </Text>
                  <TouchableOpacity
                    style={styles.secondaryActionBtn}
                    onPress={onOpenBatterySettings}>
                    <Text style={styles.secondaryActionText}>
                      Abrir ajustes de Batería
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.tipFooter}>
                  Tip: Puedes probar el semáforo y el aviso de chat en la
                  pestaña "Simulador" antes de conectarte a Uber.
                </Text>
              </View>
            )}
          </ScrollView>

          {/* Barra inferior con margen seguro para Android 15/16 */}
          <View style={styles.footer}>
            {step > 1 ? (
              <TouchableOpacity
                style={styles.backBtn}
                onPress={() => setStep(step === 3 ? 2 : 1)}>
                <Text style={styles.backBtnText}>Atrás</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.backPlaceholder} />
            )}

            {step < 3 ? (
              <TouchableOpacity
                style={styles.nextBtn}
                onPress={() => setStep(step === 1 ? 2 : 3)}>
                <Text style={styles.nextBtnText}>Siguiente →</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={styles.finishBtn} onPress={onComplete}>
                <Text style={styles.nextBtnText}>Comenzar</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0F172A',
    paddingTop: 46,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    marginBottom: 10,
  },
  stepPill: {
    color: '#7DD3FC',
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  skipText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '700',
  },
  progressTrack: {
    height: 4,
    backgroundColor: '#1E293B',
    marginHorizontal: 18,
    borderRadius: 999,
    overflow: 'hidden',
    marginBottom: 16,
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#22C55E',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingBottom: 24,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 6,
  },
  subtitle: {
    color: '#CBD5E1',
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 16,
  },
  statusHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeOn: {
    backgroundColor: '#15803D',
  },
  badgeOff: {
    backgroundColor: '#B91C1C',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  infoCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#334155',
  },
  infoTitle: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 6,
  },
  infoBullet: {
    color: '#CBD5E1',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 6,
  },
  warningCard: {
    backgroundColor: 'rgba(161, 98, 7, 0.2)',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#EAB308',
  },
  warningTitle: {
    color: '#FDE047',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 6,
  },
  warningText: {
    color: '#FEF9C3',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 8,
  },
  warningStep: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 4,
  },
  sectionLabel: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  settingCard: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#334155',
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  settingTextWrap: {
    flex: 1,
    paddingRight: 10,
  },
  settingTitle: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  settingHint: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: '#334155',
    marginVertical: 10,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  stepBtnText: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 13,
  },
  stepVal: {
    color: '#38BDF8',
    fontWeight: '800',
    fontSize: 15,
    minWidth: 46,
    textAlign: 'center',
  },
  primaryActionBtn: {
    backgroundColor: '#0284C7',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  secondaryActionBtn: {
    backgroundColor: '#172554',
    borderWidth: 1,
    borderColor: '#38BDF8',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 8,
  },
  secondaryActionText: {
    color: '#7DD3FC',
    fontWeight: '700',
    fontSize: 13,
  },
  tipFooter: {
    color: '#94A3B8',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: 4,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 32,
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
    gap: 10,
  },
  backBtn: {
    backgroundColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  backBtnText: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 14,
  },
  backPlaceholder: {
    width: 72,
  },
  nextBtn: {
    flex: 1,
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  finishBtn: {
    flex: 1,
    backgroundColor: '#15803D',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  nextBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
  },
});
