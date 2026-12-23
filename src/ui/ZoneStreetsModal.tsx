import React, {useEffect, useMemo, useState} from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {EditionConfig, getActiveEditionConfig} from '../config/editionConfig';
import {
  formatZoneOverridesExport,
  ZoneImportMode,
  ZoneOverrides,
  ZoneOverridesImportResult,
} from '../data/zoneOverridesStore';
import {normalizeAddress} from '../domain/parser/AddressNormalizer';
import {DEFAULT_BLUE_ZONES} from '../domain/rules/BlueZoneRule';
import {DEFAULT_RED_ZONES} from '../domain/rules/RedZoneRule';

export type ZoneTab = 'RED' | 'BLUE';

export interface ZoneStreetsModalProps {
  visible: boolean;
  initialTab?: ZoneTab;
  edition?: EditionConfig;
  zoneOverrides: ZoneOverrides;
  onClose: () => void;
  onAddRed: (street: string) => void;
  onExcludeRed: (street: string) => void;
  onRestoreRed: (street: string) => void;
  onRemoveCustomRed: (street: string) => void;
  onAddBlue: (street: string) => void;
  onExcludeBlue: (street: string) => void;
  onRestoreBlue: (street: string) => void;
  onRemoveCustomBlue: (street: string) => void;
  onImportJson?: (
    rawText: string,
    mode: ZoneImportMode,
  ) => ZoneOverridesImportResult;
  onResetAll: () => void;
}

interface BaseStreetItem {
  street: string;
  norm: string;
  zoneName: string;
}

const MAX_VISIBLE_BASE = 40;

export function ZoneStreetsModal({
  visible,
  initialTab = 'RED',
  edition,
  zoneOverrides,
  onClose,
  onAddRed,
  onExcludeRed,
  onRestoreRed,
  onRemoveCustomRed,
  onAddBlue,
  onExcludeBlue,
  onRestoreBlue,
  onRemoveCustomBlue,
  onImportJson,
  onResetAll,
}: ZoneStreetsModalProps): React.JSX.Element {
  const activeEdition = edition ?? getActiveEditionConfig();
  const useBaseZones = activeEdition.useQuilicuraBaseZones;

  const [activeTab, setActiveTab] = useState<ZoneTab>(initialTab);
  const [newStreet, setNewStreet] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const [importText, setImportText] = useState<string>('');

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
      setNewStreet('');
      setSearchQuery('');
      setImportOpen(false);
      setImportText('');
    }
  }, [visible, initialTab]);

  const isRed = activeTab === 'RED';
  const customList = isRed ? zoneOverrides.redAdded : zoneOverrides.blueAdded;
  const excludedList = isRed
    ? zoneOverrides.redExcluded
    : zoneOverrides.blueExcluded;

  const totalOverrides =
    zoneOverrides.redAdded.length +
    zoneOverrides.redExcluded.length +
    zoneOverrides.blueAdded.length +
    zoneOverrides.blueExcluded.length;

  const activeBaseStreets = useMemo<BaseStreetItem[]>(() => {
    if (!useBaseZones) {
      return [];
    }
    const zones = isRed ? DEFAULT_RED_ZONES : DEFAULT_BLUE_ZONES;
    const excludedNorms = new Set(
      excludedList.map(s => normalizeAddress(s)).filter(Boolean),
    );
    const seen = new Set<string>();
    const items: BaseStreetItem[] = [];

    for (const zone of zones) {
      if (!zone.enabled) {
        continue;
      }
      for (const street of zone.streets) {
        const norm = normalizeAddress(street);
        if (!norm || seen.has(norm) || excludedNorms.has(norm)) {
          continue;
        }
        seen.add(norm);
        items.push({street, norm, zoneName: zone.name});
      }
    }

    return items.sort((a, b) => a.street.localeCompare(b.street));
  }, [useBaseZones, isRed, excludedList]);

  const filteredBaseStreets = useMemo(() => {
    const qNorm = normalizeAddress(searchQuery);
    if (!qNorm) {
      return activeBaseStreets;
    }
    return activeBaseStreets.filter(
      item =>
        item.norm.includes(qNorm) ||
        normalizeAddress(item.zoneName).includes(qNorm),
    );
  }, [activeBaseStreets, searchQuery]);

  const handleAddManual = () => {
    const trimmed = newStreet.replace(/[\s\u00a0]+/g, ' ').trim();
    const norm = normalizeAddress(trimmed);
    if (norm.length < 4) {
      Alert.alert(
        'Nombre muy corto',
        'Escribe al menos 4 letras (ej: "La Pintana" o "Pasaje Los Álamos").',
      );
      return;
    }

    const alreadyInCustom = customList.some(s => normalizeAddress(s) === norm);
    const alreadyInBase = activeBaseStreets.some(item => item.norm === norm);
    if (alreadyInCustom || alreadyInBase) {
      Alert.alert(
        'Ya está en la lista',
        `"${trimmed}" ya está en ${isRed ? 'Zona Roja' : 'Zona Azul'}.`,
      );
      return;
    }

    if (isRed) {
      onAddRed(trimmed);
    } else {
      onAddBlue(trimmed);
    }
    setNewStreet('');
  };

  const confirmRemoveCustom = (street: string) => {
    Alert.alert(
      'Quitar de la lista',
      `¿Eliminar "${street}" de ${isRed ? 'Zona Roja' : 'Zona Azul'}?`,
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Quitar',
          style: 'destructive',
          onPress: () => {
            if (isRed) {
              onRemoveCustomRed(street);
            } else {
              onRemoveCustomBlue(street);
            }
          },
        },
      ],
    );
  };

  const confirmExcludeBase = (street: string) => {
    Alert.alert(
      'Excluir calle base',
      `¿Excluir "${street}" de ${
        isRed ? 'Zona Roja' : 'Zona Azul'
      }?\nPodrás restaurarla cuando quieras desde esta pantalla.`,
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Excluir',
          onPress: () => {
            if (isRed) {
              onExcludeRed(street);
            } else {
              onExcludeBlue(street);
            }
          },
        },
      ],
    );
  };

  const confirmRestoreExcluded = (street: string) => {
    Alert.alert(
      'Restaurar calle',
      `¿Volver a activar "${street}" dentro de ${
        isRed ? 'Zona Roja' : 'Zona Azul'
      }?`,
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Restaurar',
          onPress: () => {
            if (isRed) {
              onRestoreRed(street);
            } else {
              onRestoreBlue(street);
            }
          },
        },
      ],
    );
  };

  const handleExport = async () => {
    try {
      await Share.share({
        title: activeEdition.exportTitle,
        message: formatZoneOverridesExport(zoneOverrides),
      });
    } catch {
      Alert.alert(
        'No se pudo compartir',
        'Intenta nuevamente cuando tengas una app disponible para recibir texto.',
      );
    }
  };

  const runImport = (mode: ZoneImportMode) => {
    if (!onImportJson) {
      return;
    }
    const exec = () => {
      const res = onImportJson(importText, mode);
      if (!res.ok) {
        Alert.alert('No se pudo importar', res.error ?? 'JSON inválido.');
        return;
      }
      setImportText('');
      setImportOpen(false);
      Alert.alert(
        'Zonas importadas',
        `Se cargaron ${res.addedRedCount} zonas Rojas y ${res.addedBlueCount} zonas Azules (${
          mode === 'REPLACE' ? 'reemplazadas' : 'sumadas'
        }).`,
      );
    };

    if (mode === 'REPLACE') {
      Alert.alert(
        'Reemplazar zonas actuales',
        'Se borrarán tus zonas actuales y se cargarán solo las del JSON pegado. ¿Continuar?',
        [
          {text: 'Cancelar', style: 'cancel'},
          {text: 'Reemplazar', style: 'destructive', onPress: exec},
        ],
      );
    } else {
      exec();
    }
  };

  const confirmResetAll = () => {
    Alert.alert(
      useBaseZones ? 'Restaurar calles base' : 'Limpiar mis zonas',
      useBaseZones
        ? '¿Borrar todas las calles personalizadas y volver a activar todas las excluidas (Roja y Azul)?'
        : '¿Borrar todas tus calles y sectores guardados en Zona Roja y Zona Azul?',
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: useBaseZones ? 'Restaurar todo' : 'Limpiar todo',
          style: 'destructive',
          onPress: onResetAll,
        },
      ],
    );
  };

  const redTabLabel = useBaseZones
    ? `Zona Roja (${zoneOverrides.redAdded.length > 0 ? `+${zoneOverrides.redAdded.length}` : '0'} / -${zoneOverrides.redExcluded.length})`
    : `Zona Roja (${zoneOverrides.redAdded.length})`;

  const blueTabLabel = useBaseZones
    ? `Zona Azul (${zoneOverrides.blueAdded.length > 0 ? `+${zoneOverrides.blueAdded.length}` : '0'} / -${zoneOverrides.blueExcluded.length})`
    : `Zona Azul (${zoneOverrides.blueAdded.length})`;

  const customListTitle = useBaseZones
    ? `Agregadas manualmente (${customList.length})`
    : isRed
      ? `Bloqueadas en Zona Roja (${customList.length})`
      : `Con recargo en Zona Azul (${customList.length})`;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={onClose}>
      {visible ? (
        <View style={styles.root}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTextWrap}>
              <Text style={styles.title}>
                {useBaseZones ? 'Gestionar calles' : 'Gestionar zonas'}
              </Text>
              <Text style={styles.subtitle}>
                {useBaseZones
                  ? 'Cambios locales · aplican al instante en vivo'
                  : 'Escribe una calle, sector o comuna y toca + Agregar'}
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeBtnText}>Cerrar</Text>
            </TouchableOpacity>
          </View>

          {/* Tabs Roja / Azul */}
          <View style={styles.tabRow}>
            <TouchableOpacity
              style={[styles.tabBtn, isRed && styles.tabBtnRedActive]}
              onPress={() => setActiveTab('RED')}>
              <Text style={[styles.tabText, isRed && styles.tabTextActive]}>
                {redTabLabel}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, !isRed && styles.tabBtnBlueActive]}
              onPress={() => setActiveTab('BLUE')}>
              <Text style={[styles.tabText, !isRed && styles.tabTextActive]}>
                {blueTabLabel}
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled">
            {/* Alta manual */}
            <Text style={styles.sectionTitle}>
              {useBaseZones
                ? `Agregar calle a ${isRed ? 'Zona Roja' : 'Zona Azul'}`
                : `Nueva entrada en ${isRed ? 'Zona Roja (bloquear)' : 'Zona Azul (recargo)'}`}
            </Text>
            <View style={styles.addRow}>
              <TextInput
                style={styles.input}
                placeholder={
                  useBaseZones
                    ? 'Ej: Pasaje Los Álamos'
                    : 'Ej: La Pintana o Pje. Los Álamos'
                }
                placeholderTextColor="#64748B"
                value={newStreet}
                onChangeText={setNewStreet}
                returnKeyType="done"
                onSubmitEditing={handleAddManual}
              />
              <TouchableOpacity
                style={[
                  styles.addBtn,
                  isRed ? styles.addBtnRed : styles.addBtnBlue,
                ]}
                onPress={handleAddManual}>
                <Text style={styles.addBtnText}>+ Agregar</Text>
              </TouchableOpacity>
            </View>

            {!useBaseZones && (
              <Text style={styles.helperNote}>
                {isRed
                  ? 'Cualquier viaje con origen o destino en estos lugares se marcará en ROJO. También puedes agregarlos con 1 toque desde el Historial.'
                  : 'Cualquier viaje en estos lugares exigirá tu % de recargo de Zona Azul para ponerse en VERDE.'}
              </Text>
            )}

            {/* Lista agregada */}
            <Text style={styles.sectionTitle}>{customListTitle}</Text>
            <View style={styles.card}>
              {customList.length === 0 ? (
                <Text style={styles.emptyLine}>
                  {useBaseZones
                    ? 'No has agregado calles manuales en esta zona.'
                    : `Sin entradas aún. Escribe arriba una calle o comuna y toca "+ Agregar"${
                        onImportJson
                          ? ', o usa "Importar JSON" abajo si alguien te compartió su lista.'
                          : '.'
                      }`}
                </Text>
              ) : (
                customList.map((street, idx) => (
                  <View
                    key={`custom_${street}`}
                    style={[styles.itemRow, idx > 0 && styles.itemBorder]}>
                    <Text style={styles.itemName} numberOfLines={1}>
                      {street}
                    </Text>
                    <TouchableOpacity
                      style={styles.smallDangerBtn}
                      onPress={() => confirmRemoveCustom(street)}>
                      <Text style={styles.smallDangerText}>Quitar</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </View>

            {/* Secciones solo cuando existen zonas base precargadas (edición personal) */}
            {useBaseZones && (
              <>
                <Text style={styles.sectionTitle}>
                  Excluidas de la base ({excludedList.length})
                </Text>
                <View style={styles.card}>
                  {excludedList.length === 0 ? (
                    <Text style={styles.emptyLine}>
                      Ninguna calle base excluida en esta zona.
                    </Text>
                  ) : (
                    excludedList.map((street, idx) => (
                      <View
                        key={`excl_${street}`}
                        style={[styles.itemRow, idx > 0 && styles.itemBorder]}>
                        <Text style={styles.itemNameMuted} numberOfLines={1}>
                          {street}
                        </Text>
                        <TouchableOpacity
                          style={styles.smallRestoreBtn}
                          onPress={() => confirmRestoreExcluded(street)}>
                          <Text style={styles.smallRestoreText}>Restaurar</Text>
                        </TouchableOpacity>
                      </View>
                    ))
                  )}
                </View>

                <Text style={styles.sectionTitle}>
                  Calles base activas ({filteredBaseStreets.length})
                </Text>
                <TextInput
                  style={styles.searchInput}
                  placeholder="Buscar calle o sector (ej: volcán, campino)..."
                  placeholderTextColor="#64748B"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
                <View style={styles.card}>
                  {filteredBaseStreets.length === 0 ? (
                    <Text style={styles.emptyLine}>
                      Sin coincidencias para "{searchQuery}".
                    </Text>
                  ) : (
                    <>
                      {filteredBaseStreets
                        .slice(0, MAX_VISIBLE_BASE)
                        .map((item, idx) => (
                          <View
                            key={`base_${item.norm}`}
                            style={[
                              styles.itemRow,
                              idx > 0 && styles.itemBorder,
                            ]}>
                            <View style={styles.itemTextWrap}>
                              <Text style={styles.itemName} numberOfLines={1}>
                                {item.street}
                              </Text>
                              <Text style={styles.itemSub} numberOfLines={1}>
                                {item.zoneName}
                              </Text>
                            </View>
                            <TouchableOpacity
                              style={styles.smallNeutralBtn}
                              onPress={() => confirmExcludeBase(item.street)}>
                              <Text style={styles.smallNeutralText}>
                                Excluir
                              </Text>
                            </TouchableOpacity>
                          </View>
                        ))}
                      {filteredBaseStreets.length > MAX_VISIBLE_BASE && (
                        <Text style={styles.moreHint}>
                          Mostrando {MAX_VISIBLE_BASE} de{' '}
                          {filteredBaseStreets.length} calles · escribe en el
                          buscador para filtrar.
                        </Text>
                      )}
                    </>
                  )}
                </View>
              </>
            )}

            {/* Respaldo / compartir listas por JSON (opcional) */}
            <Text style={styles.sectionTitle}>
              Respaldo y compartir (opcional)
            </Text>

            {onImportJson && importOpen && (
              <View style={styles.importBox}>
                <Text style={styles.importTitle}>
                  Pegar lista JSON (compartida por WhatsApp)
                </Text>
                <TextInput
                  style={styles.importInput}
                  multiline
                  numberOfLines={4}
                  textAlignVertical="top"
                  placeholder='Ej: {"redAdded": ["La Pintana", "Bajos de Mena"], "blueAdded": ["Lo Campino"]}'
                  placeholderTextColor="#64748B"
                  value={importText}
                  onChangeText={setImportText}
                />
                <View style={styles.importActionsRow}>
                  <TouchableOpacity
                    style={styles.importMergeBtn}
                    onPress={() => runImport('MERGE')}>
                    <Text style={styles.importBtnText}>Sumar a las mías</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.importReplaceBtn}
                    onPress={() => runImport('REPLACE')}>
                    <Text style={styles.importBtnText}>Reemplazar</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <View style={styles.footerRow}>
              <TouchableOpacity
                style={styles.exportBtn}
                onPress={() => void handleExport()}>
                <Text style={styles.exportBtnText}>Exportar JSON</Text>
              </TouchableOpacity>
              {onImportJson && (
                <TouchableOpacity
                  style={styles.importToggleBtn}
                  onPress={() => setImportOpen(prev => !prev)}>
                  <Text style={styles.importToggleText}>
                    {importOpen ? 'Ocultar' : 'Importar JSON'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {totalOverrides > 0 && (
              <TouchableOpacity
                style={styles.resetAllFullBtn}
                onPress={confirmResetAll}>
                <Text style={styles.resetAllText}>
                  {useBaseZones
                    ? 'Restaurar todo a base'
                    : 'Limpiar todas mis zonas'}
                </Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0F172A',
    paddingTop: 44,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerTextWrap: {
    flex: 1,
    paddingRight: 10,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 20,
    fontWeight: '800',
  },
  subtitle: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
  },
  closeBtnText: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 13,
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 4,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  tabBtnRedActive: {
    backgroundColor: '#B91C1C',
  },
  tabBtnBlueActive: {
    backgroundColor: '#1D4ED8',
  },
  tabText: {
    color: '#94A3B8',
    fontWeight: '700',
    fontSize: 12,
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 48,
  },
  sectionTitle: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 8,
    marginTop: 12,
  },
  helperNote: {
    color: '#94A3B8',
    fontSize: 12,
    marginBottom: 6,
    lineHeight: 17,
  },
  addRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#475569',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#F8FAFC',
    fontSize: 14,
  },
  searchInput: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#F8FAFC',
    fontSize: 13,
    marginBottom: 8,
  },
  addBtn: {
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addBtnRed: {
    backgroundColor: '#DC2626',
  },
  addBtnBlue: {
    backgroundColor: '#2563EB',
  },
  addBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  emptyLine: {
    color: '#94A3B8',
    fontSize: 12,
    paddingVertical: 6,
    lineHeight: 18,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  itemBorder: {
    borderTopWidth: 1,
    borderTopColor: '#334155',
  },
  itemTextWrap: {
    flex: 1,
    paddingRight: 10,
  },
  itemName: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
    paddingRight: 8,
  },
  itemNameMuted: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
    paddingRight: 8,
    textDecorationLine: 'line-through',
  },
  itemSub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 1,
  },
  smallDangerBtn: {
    backgroundColor: 'rgba(185, 28, 28, 0.35)',
    borderWidth: 1,
    borderColor: '#DC2626',
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  smallDangerText: {
    color: '#FECACA',
    fontSize: 11,
    fontWeight: '700',
  },
  smallRestoreBtn: {
    backgroundColor: 'rgba(21, 128, 61, 0.35)',
    borderWidth: 1,
    borderColor: '#22C55E',
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  smallRestoreText: {
    color: '#BBF7D0',
    fontSize: 11,
    fontWeight: '700',
  },
  smallNeutralBtn: {
    backgroundColor: '#334155',
    borderWidth: 1,
    borderColor: '#475569',
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  smallNeutralText: {
    color: '#E2E8F0',
    fontSize: 11,
    fontWeight: '700',
  },
  moreHint: {
    color: '#94A3B8',
    fontSize: 11,
    textAlign: 'center',
    paddingTop: 8,
    paddingBottom: 4,
    borderTopWidth: 1,
    borderTopColor: '#334155',
  },
  importBox: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#38BDF8',
    padding: 12,
    marginBottom: 10,
  },
  importTitle: {
    color: '#7DD3FC',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
  },
  importInput: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    padding: 10,
    color: '#F8FAFC',
    fontSize: 12,
    minHeight: 84,
    marginBottom: 10,
  },
  importActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  importMergeBtn: {
    flex: 1,
    backgroundColor: '#15803D',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  importReplaceBtn: {
    flex: 1,
    backgroundColor: '#B91C1C',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  importBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  footerRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  exportBtn: {
    flex: 1,
    backgroundColor: '#0284C7',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  exportBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  importToggleBtn: {
    flex: 1,
    backgroundColor: '#172554',
    borderWidth: 1,
    borderColor: '#38BDF8',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  importToggleText: {
    color: '#7DD3FC',
    fontWeight: '700',
    fontSize: 13,
  },
  resetAllFullBtn: {
    marginTop: 10,
    backgroundColor: '#334155',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  resetAllText: {
    color: '#FCA5A5',
    fontWeight: '700',
    fontSize: 13,
  },
});
