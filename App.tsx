import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Image,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  StatusBar,
  Platform,
  Modal,
  RefreshControl,
  AppState,
  Dimensions,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as NavigationBar from 'expo-navigation-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as VideoThumbnails from 'expo-video-thumbnails';

type MediaKind = 'image' | 'video';

interface StatusData {
  uri: string;
  id: string;
  fileName: string;
  mediaType: MediaKind;
  thumbnailUri?: string;
}

interface AlertState {
  visible: boolean;
  title: string;
  message: string;
  type: 'success' | 'error' | 'info';
}

const STATUSES_DIR_URI_KEY = 'STATUSES_DIR_URI';
const ALBUM_NAME = 'Whatsapp Statuses';

const StatusThumb = React.memo(({ item, isSelected, onPress }: { item: StatusData; isSelected: boolean; onPress: (item: StatusData) => void; }) => {
  const { width } = Dimensions.get('window');
  const numColumns = 2;
  const gap = 16;
  const thumbSize = (width - gap * (numColumns + 1)) / numColumns;

  const handlePress = useCallback(() => onPress(item), [onPress, item]);

  return (
    <TouchableOpacity
      style={[styles.thumbContainer, { width: thumbSize, height: thumbSize * 1.6 }, isSelected && styles.thumbSelected]}
      onPress={handlePress}
      activeOpacity={0.8}
    >
      <Image
        source={{ uri: item.thumbnailUri ?? item.uri }}
        style={styles.thumbnail}
        resizeMode="cover"
      />
      {item.mediaType === 'video' && <View style={styles.videoIcon}><Text>▶️</Text></View>}
      {isSelected && <View style={styles.selectionOverlay}><Text style={styles.selectionCheck}>✓</Text></View>}
    </TouchableOpacity>
  );
});

function AppContent() {
  const insets = useSafeAreaInsets();

  const [statuses, setStatuses] = useState<StatusData[]>([]);
  const [selected, setSelected] = useState<StatusData[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [statusesDirUri, setStatusesDirUri] = useState<string | null>(null);
  const [alert, setAlert] = useState<AlertState>({ visible: false, title: '', message: '', type: 'info' });

  const appState = useRef(AppState.currentState);
  const [mediaLibraryPermission, requestMediaLibraryPermission] = MediaLibrary.usePermissions();

  const showAlert = useCallback((title: string, message: string, type: AlertState['type'] = 'info') => {
    setAlert({ visible: true, title, message, type });
  }, []);

  const hideAlert = useCallback(() => setAlert(prev => ({ ...prev, visible: false })), []);

  useEffect(() => {
    if (alert.visible && alert.type !== 'error') {
      const timer = setTimeout(() => hideAlert(), 3000);
      return () => clearTimeout(timer);
    }
  }, [alert, hideAlert]);

  const getFileNameFromUri = (uri: string): string => decodeURIComponent(uri.split('/').pop() || `file_${Date.now()}`);
  const detectMediaTypeFromName = (name: string): MediaKind | null => {
    const ext = (name.match(/\.[^.]*$/)?.[0] || '').toLowerCase();
    if (['.mp4', '.mkv', '.webm'].includes(ext)) return 'video';
    if (['.jpg', '.jpeg', '.png', '.gif'].includes(ext)) return 'image';
    return null;
  };

  const loadStatuses = useCallback(async (isRefreshing = false) => {
    if (!statusesDirUri) return;
    if (!isRefreshing) setIsLoading(true);
    try {
      const files = await FileSystem.StorageAccessFramework.readDirectoryAsync(statusesDirUri);
      const statusPromises = files.map(async (uri): Promise<StatusData | null> => {
        const fileName = getFileNameFromUri(uri);
        const mediaType = detectMediaTypeFromName(fileName);
        if (!mediaType || fileName.endsWith('.nomedia')) return null;
        let thumbnailUri: string | undefined;
        if (mediaType === 'video') {
          try {
            const { uri: thumb } = await VideoThumbnails.getThumbnailAsync(uri, { time: 1000 });
            thumbnailUri = thumb;
          } catch (err) {
            console.warn(`Error generating thumbnail for ${fileName}:`, err);
          }
        }
        return { uri, id: uri, fileName, mediaType, thumbnailUri };
      });
      const resolvedStatuses = (await Promise.all(statusPromises)).filter((s): s is StatusData => s !== null);
      setStatuses(resolvedStatuses.sort((a, b) => a.fileName.localeCompare(b.fileName)));
    } catch (e) {
      console.error('Error loading statuses:', e);
      showAlert('Reading Error', 'Could not read folder. Try refreshing or select the Folder again.', 'error');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [statusesDirUri, showAlert]);

  useEffect(() => {
    const loadStoredUri = async () => {
      try {
        const uri = await AsyncStorage.getItem(STATUSES_DIR_URI_KEY);
        setStatusesDirUri(uri);
      } catch (e) { console.warn('Error reading saved URI:', e); }
      finally { setIsLoading(false); }
    };
    loadStoredUri();
  }, []);

  useEffect(() => {
    if (Platform.OS === 'android') {
      NavigationBar.setBackgroundColorAsync('#121212').catch(console.warn);
      NavigationBar.setButtonStyleAsync('light').catch(console.warn);
    }
    const checkPermissions = async () => {
      if (!(await MediaLibrary.getPermissionsAsync()).granted) {
        await requestMediaLibraryPermission();
      }
    };
    checkPermissions();
  }, [requestMediaLibraryPermission]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      if (appState.current.match(/inactive|background/) && next === 'active') {
        loadStatuses(true);
      }
      appState.current = next;
    });
    return () => sub.remove();
  }, [loadStatuses]);

  useEffect(() => {
    if (statusesDirUri) {
      loadStatuses();
    }
  }, [statusesDirUri, loadStatuses]);

  const requestStatusesDirectoryPermission = useCallback(async () => {
    if (Platform.OS !== 'android') return;
    try {
      const perms = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!perms.granted) {
        showAlert('Permission Denied', 'Could not access to Folder.', 'error');
        return;
      }
      await AsyncStorage.setItem(STATUSES_DIR_URI_KEY, perms.directoryUri);
      setStatusesDirUri(perms.directoryUri);
      showAlert('Ready!', 'Folder selected. Loading Statuses...', 'success');
      setStatuses([]);
      setSelected([]);
    } catch (e) {
      showAlert('Error', 'Could not select Folder.', 'error');
    }
  }, [showAlert]);

  const handleRefresh = useCallback(() => { setIsRefreshing(true); loadStatuses(true); }, [loadStatuses]);
  const toggleSelect = useCallback((status: StatusData) => {
    setSelected(prev => prev.some(p => p.id === status.id) ? prev.filter(p => p.id !== status.id) : [...prev, status]);
  }, []);
  const selectAll = useCallback(() => { if (statuses.length > 0) setSelected(statuses); }, [statuses]);
  const clearSelection = useCallback(() => setSelected([]), []);

  const copyToTempFile = async (sourceUri: string) => {
    const fileName = getFileNameFromUri(sourceUri);
    const destUri = FileSystem.cacheDirectory + fileName;

    try {
      await FileSystem.copyAsync({
        from: sourceUri,
        to: destUri,
      });
    } catch (error) {
      console.error(`Error while copying file ${sourceUri} to ${destUri}`, error);
      throw error;
    }

    return destUri;
  };


  const saveSelected = useCallback(async () => {
    if (selected.length === 0) return;
    setIsLoading(true);

    try {
      if (!mediaLibraryPermission?.granted) {
        const { status } = await requestMediaLibraryPermission();
        if (status !== 'granted') {
          showAlert('Permission Needed', 'Allow access to gallery to save.', 'error');
          setIsLoading(false);
          return;
        }
      }

      let album = await MediaLibrary.getAlbumAsync(ALBUM_NAME);

      const createdAssets = [];
      for (const status of selected) {
        const localPath = await copyToTempFile(status.uri);
        const asset = await MediaLibrary.createAssetAsync(localPath);
        createdAssets.push(asset);
      }

      if (!album) {
        album = await MediaLibrary.createAlbumAsync(ALBUM_NAME, createdAssets[0], false);
      } else {
        await MediaLibrary.addAssetsToAlbumAsync(createdAssets, album, false);
      }

      showAlert('Success', `${createdAssets.length} status(es) saved to album "${ALBUM_NAME}".`, 'success');

    } catch (e) {
      console.error('Error while saving status(es):', e);
      showAlert('Serious Error', 'An error happened while trying to save Statuses.', 'error');
    } finally {
      setIsLoading(false);
      setSelected([]);
    }
  }, [selected, mediaLibraryPermission, requestMediaLibraryPermission, showAlert]);



  const renderHeader = () => (
    <View style={styles.header}>
      <Text style={styles.headerTitle}>WhatsApp Statuses</Text>
      <View style={styles.headerActions}>
        <TouchableOpacity onPress={requestStatusesDirectoryPermission} style={styles.headerActionButton}>
          <Text style={styles.headerActionText}>📁</Text>
        </TouchableOpacity>
        {statuses.length > 0 && (
          <TouchableOpacity onPress={selected.length === statuses.length ? clearSelection : selectAll} style={styles.headerActionButton}>
            <Text style={styles.headerActionText}>{selected.length === statuses.length ? '✖️' : '✅'}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );

  const renderContent = () => {
    if (isLoading && statuses.length === 0) {
      return <ActivityIndicator size="large" color="#00ffff" style={styles.centeredMessage} />;
    }
    if (!statusesDirUri) {
      return (
        <View style={styles.centeredMessage}>
          <Text style={styles.emptyTitle}>Select Statuses Folder</Text>
          <Text style={styles.emptySubtitle}>Look for folder ".Statuses" in WhatsApp/Media.</Text>
          <TouchableOpacity style={styles.actionButton} onPress={requestStatusesDirectoryPermission}>
            <Text style={styles.actionButtonText}>Select Folder</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (statuses.length === 0) {
      return (
        <View style={styles.centeredMessage}>
          <Text style={styles.emptyTitle}>Could no find Statuses</Text>
          <Text style={styles.emptySubtitle}>Make sure you have viewed statuses recently.</Text>
          <TouchableOpacity style={styles.actionButton} onPress={handleRefresh}>
            <Text style={styles.actionButtonText}>Refresh</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return (
      <FlatList
        data={statuses}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <StatusThumb item={item} isSelected={selected.some(s => s.id === item.id)} onPress={toggleSelect} />}
        numColumns={2}
        contentContainerStyle={[styles.listContentContainer, { paddingBottom: 140 + insets.bottom }]}
        columnWrapperStyle={styles.listColumnWrapper}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} tintColor="#00ffff" />}
      />
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle="light-content" backgroundColor="#121212" translucent={false} />
      {renderHeader()}
      {renderContent()}

      {selected.length > 0 && (
        <TouchableOpacity
          style={[styles.downloadButton, { bottom: 28 + insets.bottom }, isLoading ? { opacity: 0.6 } : null]}
          onPress={saveSelected}
          activeOpacity={0.9}
          disabled={isLoading}
        >
          {isLoading && selected.length > 0
            ? <ActivityIndicator color="white" />
            : <Text style={styles.downloadText}>Save ({selected.length})</Text>
          }
        </TouchableOpacity>
      )}

      <Modal visible={alert.visible} transparent animationType="fade" onRequestClose={hideAlert}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContainer, styles[`modal_${alert.type}`]]}>
            <Text style={styles.modalIcon}>{alert.type === 'success' ? '✅' : alert.type === 'error' ? '❌' : 'ℹ️'}</Text>
            <Text style={styles.modalTitle}>{alert.title}</Text>
            <Text style={styles.modalMessage}>{alert.message}</Text>
            <TouchableOpacity style={styles.modalButton} onPress={hideAlert}>
              <Text style={styles.modalButtonText}>OK</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  );
}


const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#121212' },
  header: { paddingVertical: 12, paddingHorizontal: 16, backgroundColor: '#1a1a1a', alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  headerTitle: { color: 'white', fontSize: 20, fontWeight: '700' },
  headerActions: { flexDirection: 'row', gap: 8 },
  headerActionButton: { padding: 6 },
  headerActionText: { fontSize: 22, color: '#ddd' },

  listContentContainer: { paddingHorizontal: 8, paddingTop: 8 },
  listColumnWrapper: { justifyContent: 'space-between' },

  thumbContainer: { margin: 8, backgroundColor: '#222', borderRadius: 12, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent' },
  thumbSelected: { borderColor: '#1e90ff' },
  thumbnail: { width: '100%', height: '100%', backgroundColor: '#333' },
  videoIcon: { position: 'absolute', top: 8, right: 8, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 12, padding: 4 },

  selectionOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(30,144,255,0.45)', justifyContent: 'center', alignItems: 'center' },
  selectionCheck: { color: '#fff', fontSize: 40, fontWeight: 'bold' },

  downloadButton: { position: 'absolute', alignSelf: 'center', backgroundColor: '#1e90ff', paddingVertical: 14, paddingHorizontal: 32, borderRadius: 30, alignItems: 'center', justifyContent: 'center', elevation: 10, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 } },
  downloadText: { color: '#fff', fontSize: 17, fontWeight: '700' },

  centeredMessage: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 28 },
  emptyTitle: { color: '#fff', fontSize: 22, fontWeight: '700', marginBottom: 8, textAlign: 'center' },
  emptySubtitle: { color: '#aaa', fontSize: 16, textAlign: 'center', marginBottom: 24 },
  actionButton: { backgroundColor: '#1e90ff', paddingVertical: 12, paddingHorizontal: 26, borderRadius: 24, marginTop: 18 },
  actionButtonText: { color: 'white', fontWeight: '700', fontSize: 15 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalContainer: { width: '100%', maxWidth: 360, backgroundColor: '#2c2c2c', borderRadius: 14, padding: 22, alignItems: 'center', borderWidth: 1, borderColor: '#444' },
  modal_success: { borderColor: '#2ecc71' },
  modal_error: { borderColor: '#e74c3c' },
  modal_info: { borderColor: '#3498db' },
  modalIcon: { fontSize: 40, marginBottom: 12 },
  modalTitle: { color: '#fff', fontSize: 18, fontWeight: '700', textAlign: 'center', marginBottom: 8 },
  modalMessage: { color: '#ddd', fontSize: 15, textAlign: 'center', lineHeight: 22 },
  modalButton: { backgroundColor: '#555', paddingVertical: 12, paddingHorizontal: 32, borderRadius: 10, marginTop: 20 },
  modalButtonText: { color: 'white', fontWeight: '700', fontSize: 14 },
});