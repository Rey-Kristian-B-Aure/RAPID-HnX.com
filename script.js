// --- DATA STRUCTURES ---
let incidents = [];
let nextIncidentId = 1;
let rescuers = []; 
let nextRescuerId = 1;
let dispatchLines = {}; // Store references to dispatch lines
let incidentRadiusOverlays = {}; // Store references to radius overlays

// --- PRIORITY QUEUE IMPLEMENTATION FOR INCIDENTS ---

/**
 * Priority Queue implementation for managing incident dispatch
 * Higher priority incidents (High severity) are processed first
 */
class PriorityQueue {
    constructor() {
        this.items = [];
    }
    
    /**
     * Add an incident to the priority queue
     * @param {Object} incident - The incident object
     * @param {number} priority - Priority value (higher = more urgent)
     */
    enqueue(incident, priority) {
        const queueElement = { incident, priority };
        let added = false;
        
        // Insert based on priority (higher priority first)
        for (let i = 0; i < this.items.length; i++) {
            if (queueElement.priority > this.items[i].priority) {
                this.items.splice(i, 0, queueElement);
                added = true;
                break;
            }
        }
        
        // If not added, push to the end
        if (!added) {
            this.items.push(queueElement);
        }
    }
    
    /**
     * Remove and return the highest priority incident
     * @returns {Object} The highest priority incident
     */
    dequeue() {
        if (this.isEmpty()) {
            return null;
        }
        return this.items.shift().incident;
    }
    
    /**
     * Get the highest priority incident without removing it
     * @returns {Object} The highest priority incident
     */
    front() {
        if (this.isEmpty()) {
            return null;
        }
        return this.items[0].incident;
    }
    
    /**
     * Check if the queue is empty
     * @returns {boolean} True if empty, false otherwise
     */
    isEmpty() {
        return this.items.length === 0;
    }
    
    /**
     * Get the number of incidents in the queue
     * @returns {number} Queue size
     */
    size() {
        return this.items.length;
    }
    
    /**
     * Clear all incidents from the queue
     */
    clear() {
        this.items = [];
    }
    
    /**
     * Get all incidents in the queue as an array
     * @returns {Array} Array of incidents
     */
    toArray() {
        return this.items.map(item => item.incident);
    }
    
    /**
     * Remove a specific incident from the queue
     * @param {Object} incident - The incident to remove
     * @returns {boolean} True if removed, false otherwise
     */
    remove(incident) {
        const index = this.items.findIndex(item => item.incident.id === incident.id);
        if (index !== -1) {
            this.items.splice(index, 1);
            return true;
        }
        return false;
    }
    
    /**
     * Get the position of an incident in the queue
     * @param {Object} incident - The incident to find
     * @returns {number} Position (1-based) or -1 if not found
     */
    getPosition(incident) {
        const index = this.items.findIndex(item => item.incident.id === incident.id);
        return index !== -1 ? index + 1 : -1;
    }
    
    /**
     * Move an incident to a new position in the queue
     * @param {Object} incident - The incident to move
     * @param {number} newPosition - The new position (1-based)
     */
    moveToPosition(incident, newPosition) {
        if (newPosition < 1 || newPosition > this.items.length) {
            return false;
        }
        
        const currentIndex = this.items.findIndex(item => item.incident.id === incident.id);
        if (currentIndex === -1) {
            return false;
        }
        
        const item = this.items.splice(currentIndex, 1)[0];
        this.items.splice(newPosition - 1, 0, item);
        return true;
    }
}

// Initialize priority queue for incidents
const incidentPriorityQueue = new PriorityQueue();

// --- LEAFLET MAP INITIALIZATION ---
const PHILIPPINES_CENTER = [12.8797, 121.7740]; 
const INITIAL_ZOOM = 6; 

const map = L.map('map').setView(PHILIPPINES_CENTER, INITIAL_ZOOM);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors'
}).addTo(map);

let activeIncidentMarkers = {}; 
let activeRescuerMarkers = {}; 
let tempMarker = null;

// --- MAP CLICK EVENT ---
map.on('click', function(e) {
    const lat = e.latlng.lat.toFixed(6);
    const lng = e.latlng.lng.toFixed(6);
    
    // Populate Incident Report fields
    document.getElementById('lat-input').value = lat;
    document.getElementById('lng-input').value = lng;
    
    // Populate Rescuer Deployment fields
    document.getElementById('rescuer-lat-input').value = lat;
    document.getElementById('rescuer-lng-input').value = lng;
    
    // Update temporary selection marker
    if (tempMarker) {
        map.removeLayer(tempMarker);
    }
    
    // Use L.marker with a simple blue dot icon for the map selection marker
    tempMarker = L.marker([lat, lng], {
        icon: L.divIcon({
            className: 'map-select-marker',
            html: '<div style="background-color: blue; width: 10px; height: 10px; border-radius: 50%; border: 2px solid white; animation: pulse 1s infinite;"></div>',
            iconSize: [15, 15]
        })
    }).addTo(map);
});

// --- CORE UTILITY LOGIC ---

const R = 6371; // Radius of the Earth in km
function calculateDistance(lat1, lon1, lat2, lon2) {
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);
    const a = 
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return (R * c).toFixed(2);
}

function calculateSeverity(confidence) {
    if (confidence >= 3) return { level: 'High', color: '#ff0000' };
    if (confidence === 2) return { level: 'Medium', color: '#ff9800' };
    return { level: 'Low', color: '#4caf50' };
}

function getSeverityData(incident) {
    if (incident.manualSeverity) {
        let color = '#4caf50';
        if (incident.manualSeverity === 'High') color = '#ff0000';
        else if (incident.manualSeverity === 'Medium') color = '#ff9800';
        
        return { 
            level: incident.manualSeverity, 
            color: color, 
            isManual: true 
        };
    }
    return { 
        ...calculateSeverity(incident.confidence), 
        isManual: false 
    };
}

function calculatePriorityScore(severityLevel, distanceKm) {
    let severityWeight = 0;
    switch (severityLevel) {
        case 'High':
            severityWeight = 1000;
            break;
        case 'Medium':
            severityWeight = 100;
            break;
        case 'Low':
            severityWeight = 10;
            break;
    }
    return severityWeight - distanceKm;
}

// --- INCIDENT RADIUS OVERLAYS ---

/**
 * Create radius overlay for an incident
 * @param {Object} incident - The incident object
 */
function createIncidentRadius(incident) {
    const severity = getSeverityData(incident);
    const radiusOptions = getRadiusOptions(severity.level);
    
    // Remove existing radius if it exists
    removeIncidentRadius(incident.id);
    
    // Create circle overlay with 2km radius (adjustable)
    const radiusOverlay = L.circle([incident.lat, incident.lng], {
        radius: 2000, // 2km radius
        ...radiusOptions
    }).addTo(map);
    
    // Store reference
    incidentRadiusOverlays[incident.id] = radiusOverlay;
}

/**
 * Get radius styling options based on severity
 * @param {string} severityLevel - The severity level
 * @returns {Object} Styling options for the radius
 */
function getRadiusOptions(severityLevel) {
    switch (severityLevel) {
        case 'High':
            return {
                color: 'rgba(255, 0, 0, 0.7)',
                fillColor: 'rgba(255, 0, 0, 0.2)',
                weight: 2,
                className: 'radius-overlay-high'
            };
        case 'Medium':
            return {
                color: 'rgba(255, 152, 0, 0.7)',
                fillColor: 'rgba(255, 152, 0, 0.2)',
                weight: 2,
                className: 'radius-overlay-medium'
            };
        case 'Low':
            return {
                color: 'rgba(76, 175, 80, 0.7)',
                fillColor: 'rgba(76, 175, 80, 0.2)',
                weight: 2,
                className: 'radius-overlay-low'
            };
        default:
            return {
                color: 'rgba(0, 0, 0, 0.3)',
                fillColor: 'rgba(0, 0, 0, 0.1)',
                weight: 1
            };
    }
}

/**
 * Remove radius overlay for an incident
 * @param {number} incidentId - The incident ID
 */
function removeIncidentRadius(incidentId) {
    if (incidentRadiusOverlays[incidentId]) {
        map.removeLayer(incidentRadiusOverlays[incidentId]);
        delete incidentRadiusOverlays[incidentId];
    }
}

/**
 * Update radius overlay for an incident
 * @param {Object} incident - The incident object
 */
function updateIncidentRadius(incident) {
    removeIncidentRadius(incident.id);
    if (incident.status === 'active') {
        createIncidentRadius(incident);
    }
}

/**
 * Update all incident radius overlays
 */
function updateAllIncidentRadii() {
    // Clear all existing radii
    Object.values(incidentRadiusOverlays).forEach(radius => {
        map.removeLayer(radius);
    });
    incidentRadiusOverlays = {};
    
    // Create radii for all active incidents
    incidents
        .filter(inc => inc.status === 'active')
        .forEach(incident => {
            createIncidentRadius(incident);
        });
}

// --- PRIORITY QUEUE MANAGEMENT FUNCTIONS ---

/**
 * Calculate priority value based on severity
 * @param {string} severityLevel - The severity level (High, Medium, Low)
 * @returns {number} Priority value (higher = more urgent)
 */
function getPriorityValue(severityLevel) {
    switch (severityLevel) {
        case 'High': return 3;
        case 'Medium': return 2;
        case 'Low': return 1;
        default: return 0;
    }
}

/**
 * Update the priority queue with all active incidents
 */
function updatePriorityQueue() {
    // Clear the queue first
    incidentPriorityQueue.clear();
    
    // Add active incidents to the priority queue
    incidents
        .filter(inc => inc.status === 'active')
        .forEach(incident => {
            const severity = getSeverityData(incident);
            const priority = getPriorityValue(severity.level);
            incidentPriorityQueue.enqueue(incident, priority);
        });
    
    // Update the UI
    updatePriorityQueueUI();
}

/**
 * Update the priority queue UI display
 */
function updatePriorityQueueUI() {
    const queueElement = document.getElementById('dispatch-queue');
    queueElement.innerHTML = '';
    
    if (incidentPriorityQueue.isEmpty()) {
        queueElement.innerHTML = '<li style="text-align: center; color: #666;">No incidents in queue</li>';
        return;
    }
    
    const queueItems = incidentPriorityQueue.toArray();
    queueItems.forEach((incident, index) => {
        const severity = getSeverityData(incident);
        const listItem = document.createElement('li');
        listItem.className = `priority-${severity.level.toLowerCase()}`;
        
        const assignedCount = getAssignedRescuersCount(incident.id);
        const assignedBadge = assignedCount > 0 ? `<span class="assigned-rescuers">${assignedCount} team(s)</span>` : '';
        
        listItem.innerHTML = `
            <div>
                <span class="queue-position">${index + 1}</span>
                <strong>Incident #${incident.id}</strong> - ${severity.level} Priority ${assignedBadge}
            </div>
            <div style="font-size: 0.8em; color: #666; margin-left: 28px;">
                Confidence: ${incident.confidence} | ${formatTime(incident.created)}
            </div>
        `;
        queueElement.appendChild(listItem);
    });
}

/**
 * Get the queue position of an incident
 * @param {Object} incident - The incident to check
 * @returns {string} Queue position text
 */
function getQueuePositionText(incident) {
    if (incident.status === 'resolved') {
        return "Resolved";
    }
    
    const position = incidentPriorityQueue.getPosition(incident);
    if (position === -1) {
        return "Not in queue (resolved or has assigned teams)";
    }
    
    const total = incidentPriorityQueue.size();
    return `Position ${position} of ${total} in priority queue`;
}

/**
 * Get count of rescuers assigned to an incident
 * @param {number} incidentId - The incident ID
 * @returns {number} Number of assigned rescuers
 */
function getAssignedRescuersCount(incidentId) {
    return rescuers.filter(r => r.assignedIncidentId === incidentId).length;
}

/**
 * Get rescuers assigned to an incident
 * @param {number} incidentId - The incident ID
 * @returns {Array} Array of assigned rescuers
 */
function getAssignedRescuers(incidentId) {
    return rescuers.filter(r => r.assignedIncidentId === incidentId);
}

// --- ANIMATED DISPATCH LINES ---

/**
 * Create an animated line from rescuer to incident
 * @param {Object} rescuer - The rescuer object
 * @param {Object} incident - The incident object
 */
function createDispatchLine(rescuer, incident) {
    const key = `line-${rescuer.id}-${incident.id}`;
    
    // Remove existing line if it exists
    if (dispatchLines[key]) {
        map.removeLayer(dispatchLines[key]);
    }
    
    // Create a polyline with animation
    const line = L.polyline([
        [rescuer.lat, rescuer.lng],
        [incident.lat, incident.lng]
    ], {
        color: '#d32f2f',
        weight: 3,
        dashArray: '10, 10',
        className: 'animated-line'
    }).addTo(map);
    
    // Store reference
    dispatchLines[key] = line;
    
    // Add pulsing animation to the rescuer marker
    if (activeRescuerMarkers[rescuer.id]) {
        activeRescuerMarkers[rescuer.id]._icon.classList.add('pulse-animation');
    }
}

/**
 * Remove dispatch line for a rescuer
 * @param {number} rescuerId - The rescuer ID
 */
function removeDispatchLine(rescuerId) {
    // Find and remove all lines for this rescuer
    Object.keys(dispatchLines).forEach(key => {
        if (key.startsWith(`line-${rescuerId}-`)) {
            map.removeLayer(dispatchLines[key]);
            delete dispatchLines[key];
        }
    });
    
    // Remove pulsing animation from rescuer marker
    if (activeRescuerMarkers[rescuerId]) {
        activeRescuerMarkers[rescuerId]._icon.classList.remove('pulse-animation');
    }
}

/**
 * Update all dispatch lines
 */
function updateDispatchLines() {
    // Clear all existing lines
    Object.values(dispatchLines).forEach(line => {
        map.removeLayer(line);
    });
    dispatchLines = {};
    
    // Create lines for all dispatched rescuers
    rescuers
        .filter(r => r.status === 'dispatched' && r.assignedIncidentId)
        .forEach(rescuer => {
            const incident = incidents.find(i => i.id === rescuer.assignedIncidentId);
            if (incident) {
                createDispatchLine(rescuer, incident);
            }
        });
}

// --- CUSTOM ICON FUNCTIONS ---

/**
 * 🌟 Custom Incident Icon (Danger Sign)
 */
function getIncidentIcon(severityData) {
    // SVG for a warning triangle
    const color = severityData.color; // e.g., #ff0000 (Red) or #ff9800 (Orange)
    const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><path fill="${color}" d="M12 2L1 21h22L12 2zm1 16h-2v-2h2v2zm0-4h-2V7h2v7z"/></svg>`;
    const svgBase64 = btoa(svgContent);

    return L.icon({
        iconUrl: `data:image/svg+xml;base64,${svgBase64}`,
        iconSize: [35, 35],
        iconAnchor: [17, 35], // Anchor at the bottom center
        popupAnchor: [0, -35]
    });
}

/**
 * 🌟 Custom Rescuer Icon (Ambulance/Car)
 */
function getRescuerIcon(status) {
    // SVG for an ambulance/rescue vehicle
    const color = status === 'dispatched' ? '#d32f2f' : '#007bff'; // Red if dispatched, Blue if available
    const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><path fill="${color}" d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 17c-.83 0-1.5-.67-1.5-1.5S5.67 14 6.5 14s1.5.67 1.5 1.5S7.33 17 6.5 17zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5s1.5.67 1.5 1.5s-.67 1.5-1.5 1.5zM5 12l1.5-4.5h11L19 12H5z"/></svg>`;
    const svgBase64 = btoa(svgContent);

    return L.icon({
        iconUrl: `data:image/svg+xml;base64,${svgBase64}`,
        iconSize: [35, 35],
        iconAnchor: [17, 35], // Anchor at the bottom center
        popupAnchor: [0, -35]
    });
}

// --- RESCUER DEPLOYMENT & STATUS LOGIC ---

function deployRescuerManually() {
    const latInput = document.getElementById('rescuer-lat-input');
    const lngInput = document.getElementById('rescuer-lng-input');
    
    const lat = parseFloat(latInput.value);
    const lng = parseFloat(lngInput.value);

    if (isNaN(lat) || isNaN(lng)) {
        showNotification('Please click a location on the map first.', 'error');
        return;
    }

    const newRescuer = {
        id: nextRescuerId++,
        lat: lat,
        lng: lng,
        status: 'available', 
        assignedIncidentId: null,
        deployed: new Date()
    };
    rescuers.push(newRescuer);
    
    latInput.value = '';
    lngInput.value = '';

    updateMapMarkers(); 
    updateSummaryMetrics();

    showNotification(`Rescuer Team #${newRescuer.id} deployed successfully. (Available)`, 'success');
}

function openRescuerModal(rescuerId) {
    const rescuer = rescuers.find(r => r.id === rescuerId);
    if (!rescuer) return;
    
    document.getElementById('rescuer-modal-id').textContent = rescuer.id;
    document.getElementById('rescuer-modal-status').textContent = rescuer.status.toUpperCase();
    document.getElementById('rescuer-modal-status').style.color = rescuer.status === 'dispatched' ? '#d32f2f' : '#388e3c';
    document.getElementById('rescuer-modal-latlng').textContent = `${rescuer.lat.toFixed(6)}, ${rescuer.lng.toFixed(6)}`;

    const incidentListElement = document.getElementById('incident-distance-list');
    const freeBtn = document.getElementById('rescuer-free-button');
    incidentListElement.innerHTML = '';
    
    if (rescuer.status === 'dispatched') {
        freeBtn.style.display = 'block';
        const assignedInc = incidents.find(i => i.id === rescuer.assignedIncidentId);
        
        let assignedHtml = `
            <li style="background-color: #ffeaea; border-left: 5px solid red; grid-template-columns: 3fr 1fr;">
                <span>**Assigned to Incident #${assignedInc ? assignedInc.id : 'UNKNOWN'}**</span>
                <span style="font-weight: bold; color: red; text-align: right;">IN TRANSIT</span>
            </li>
        `;
        incidentListElement.innerHTML = assignedHtml;
        document.getElementById('incident-distance-count').textContent = '1';

    } else {
        freeBtn.style.display = 'none';
        
        // Get incidents from priority queue (already sorted by priority)
        const activeIncidents = incidentPriorityQueue.toArray();
        
        const prioritizedIncidents = activeIncidents.map(inc => {
            const distance = parseFloat(calculateDistance(rescuer.lat, rescuer.lng, inc.lat, inc.lng));
            const severity = getSeverityData(inc);
            const score = calculatePriorityScore(severity.level, distance);
            const queuePosition = incidentPriorityQueue.getPosition(inc);
            const assignedCount = getAssignedRescuersCount(inc.id);
            
            return {
                id: inc.id,
                distance: distance,
                severity: severity.level,
                severityColor: severity.color,
                score: score,
                queuePosition: queuePosition,
                assignedCount: assignedCount
            };
        });

        document.getElementById('incident-distance-count').textContent = prioritizedIncidents.length;

        prioritizedIncidents.forEach((d, index) => {
            const listItem = document.createElement('li');
            
            if (index === 0) {
                listItem.style.backgroundColor = '#fff8e1';
                listItem.style.border = '2px solid orange';
            }

            listItem.style.borderLeftColor = d.severityColor;
            
            const assignedBadge = d.assignedCount > 0 ? `<span class="assigned-rescuers">${d.assignedCount} team(s)</span>` : '';
            
            listItem.innerHTML = `
                <div>
                    Incident **#${d.id}** <span style="color: ${d.severityColor}; font-weight: bold;">(${d.severity})</span> ${assignedBadge}
                    <div class="score-label">Queue Position: ${d.queuePosition} | Priority Score: ${d.score.toFixed(1)}</div>
                </div>
                <div class="distance-metric">${d.distance} km</div>
                <button class="assign-btn" onclick="assignRescuerToIncident(${rescuer.id}, ${d.id})">ASSIGN</button>
            `;
            incidentListElement.appendChild(listItem);
        });
        
        if (prioritizedIncidents.length === 0) {
             incidentListElement.innerHTML = '<li style="border: none; text-align: center;">No Active Incidents to Assign.</li>';
        }
    }
    
    document.getElementById('rescuer-modal').style.display = 'block';
    map.flyTo([rescuer.lat, rescuer.lng], 12);
}

function assignRescuerToIncident(rescuerId, incidentId) {
    const rescuer = rescuers.find(r => r.id === rescuerId);
    const incident = incidents.find(i => i.id === incidentId);

    if (rescuer && incident && rescuer.status === 'available' && incident.status === 'active') {
        rescuer.status = 'dispatched';
        rescuer.assignedIncidentId = incidentId;

        // Create animated dispatch line
        createDispatchLine(rescuer, incident);

        closeModal('rescuer');
        updateIncidentList();
        updateMapMarkers();
        updateSummaryMetrics();
        updatePriorityQueue();
        
        showNotification(`Team #${rescuer.id} DISPATCHED to Incident #${incidentId}!`, 'success');
    } else {
        showNotification('Assignment failed (Rescuer unavailable or Incident resolved).', 'error');
    }
}

function unassignRescuer(rescuerId) {
    const rescuer = rescuers.find(r => r.id === rescuerId);
    
    if (rescuer && rescuer.status === 'dispatched') {
        const incidentId = rescuer.assignedIncidentId;
        
        rescuer.status = 'available';
        rescuer.assignedIncidentId = null;

        // Remove dispatch line
        removeDispatchLine(rescuerId);

        updateIncidentList();
        updateMapMarkers();
        updateSummaryMetrics();
        updatePriorityQueue();
        
        showNotification(`Team #${rescuerId} unassigned from Incident #${incidentId}`, 'info');
        
        // Refresh the incident modal if it's open for the affected incident
        const modalId = document.getElementById('modal-id').textContent;
        if (modalId && parseInt(modalId) === incidentId) {
            openIncidentModal(incidentId);
        }
    }
}

function freeRescuer() {
    const rescuerId = parseInt(document.getElementById('rescuer-modal-id').textContent);
    const rescuer = rescuers.find(r => r.id === rescuerId);

    if (rescuer && rescuer.status === 'dispatched') {
        const incidentId = rescuer.assignedIncidentId;
        
        rescuer.status = 'available';
        rescuer.assignedIncidentId = null;

        // Remove dispatch line
        removeDispatchLine(rescuerId);

        closeModal('rescuer');
        updateIncidentList();
        updateMapMarkers();
        updateSummaryMetrics();
        updatePriorityQueue();
        
        showNotification(`Team #${rescuerId} is now AVAILABLE.`, 'success');
    }
}

// --- INCIDENT LOGIC ---

function findOrCreateIncident(lat, lng) {
    const range = 0.02; // ~2km radius for absorption
    
    // Check if there's an existing incident within range
    const existingIncident = incidents.find(inc =>
        calculateDistance(lat, lng, inc.lat, inc.lng) <= 2 && // Within 2km
        inc.status === 'active'
    );

    if (existingIncident) {
        return existingIncident;
    } else {
        const newIncident = {
            id: nextIncidentId++,
            lat: parseFloat(lat),
            lng: parseFloat(lng),
            created: new Date(),
            confidence: 0,
            clues: [],
            status: 'active',
            manualSeverity: null
        };
        incidents.push(newIncident);
        
        // Add to priority queue
        const severity = getSeverityData(newIncident);
        const priority = getPriorityValue(severity.level);
        incidentPriorityQueue.enqueue(newIncident, priority);
        
        // Create radius overlay
        createIncidentRadius(newIncident);
        
        return newIncident;
    }
}

function submitClue() {
    const latInput = document.getElementById('lat-input');
    const lngInput = document.getElementById('lng-input');
    const descriptionInput = document.getElementById('description-input');
    
    const lat = latInput.value;
    const lng = lngInput.value;
    const description = descriptionInput.value.trim();

    if (!lat || !lng || !description) {
        showNotification('Please click the map and provide a description.', 'error');
        return;
    }

    const incident = findOrCreateIncident(lat, lng);

    if (incident.manualSeverity) {
         incident.manualSeverity = null;
         showNotification(`Manual override cleared by new report for Incident #${incident.id}. Reverting to automatic severity.`, 'info');
    }
    
    incident.confidence += 1;
    incident.clues.push({
        id: incident.clues.length + 1,
        timestamp: new Date(),
        description: description,
        lat: parseFloat(lat),
        lng: parseFloat(lng)
    });

    // Update radius overlay with new severity
    updateIncidentRadius(incident);

    // Clear ONLY the Incident Report fields after successful submission
    latInput.value = '';
    lngInput.value = '';
    descriptionInput.value = '';
    
    // Clear the shared map selection marker
    if (tempMarker) {
        map.removeLayer(tempMarker);
        tempMarker = null;
    }
    
    // Update priority queue with new priority
    updatePriorityQueue();
    
    updateIncidentList();
    updateMapMarkers();
    updateSummaryMetrics();
    
    showNotification(`Clue submitted. Incident #${incident.id} updated.`, 'success');
}

function updateIncidentList() {
    // Sort incidents by priority (using the queue order)
    const queueOrder = incidentPriorityQueue.toArray();
    const incidentsWithRescuers = incidents.filter(inc => 
        inc.status === 'active' && getAssignedRescuersCount(inc.id) > 0
    );
    
    // Combine and deduplicate
    const allActiveIncidents = [...new Set([...queueOrder, ...incidentsWithRescuers])];
    
    const listElement = document.getElementById('incident-list');
    listElement.innerHTML = '';
    
    allActiveIncidents.forEach(incident => {
        const severity = getSeverityData(incident);
        const assignedCount = getAssignedRescuersCount(incident.id);
        const assignedBadge = assignedCount > 0 ? `<span class="assigned-rescuers">${assignedCount} team(s)</span>` : '';
        
        const listItem = document.createElement('li');
        
        listItem.className = `incident-item priority-${severity.level.toLowerCase()}`; 
        listItem.setAttribute('onclick', `openIncidentModal(${incident.id})`);
        
        const manualTag = severity.isManual ? 
            `<span style="color:#856404; font-weight:bold; font-size: 0.8em; margin-left: 5px;">(M)</span>` : 
            '';
        
        // Show queue position for active incidents
        let queueInfo = '';
        if (incident.status === 'active') {
            const position = incidentPriorityQueue.getPosition(incident);
            if (position !== -1) {
                queueInfo = `<div style="font-size: 0.8em; color: #666;">Queue Position: ${position}</div>`;
            }
        }
        
        listItem.innerHTML = `
            <div><strong>Incident #${incident.id}</strong> - ${severity.level} Priority ${manualTag} ${assignedBadge}</div>
            <div style="font-size: 0.9em; color: #666;">
                Confidence: ${incident.confidence} Clue(s)
                <span style="float: right;">${formatTime(incident.created)}</span>
            </div>
            ${queueInfo}
        `;
        listElement.appendChild(listItem);
    });

    if (allActiveIncidents.length === 0) {
        listElement.innerHTML = '<li style="color:#666; text-align:center;">No active incidents. Good job!</li>';
    }
}

// --- MAP MARKER LOGIC ---

function updateMapMarkers() {
    // 1. Update Incident Markers
    for (const id in activeIncidentMarkers) {
        map.removeLayer(activeIncidentMarkers[id]);
    }
    activeIncidentMarkers = {};

    incidents.filter(inc => inc.status === 'active').forEach(incident => {
        const severity = getSeverityData(incident);
        const color = severity.color;
        const assignedCount = getAssignedRescuersCount(incident.id);

        const customIcon = getIncidentIcon(severity);

        const marker = L.marker([incident.lat, incident.lng], { icon: customIcon }).addTo(map);

        let popupText = `
            <b>Incident #${incident.id}</b><br>
            Severity: <span style="color: ${color}; font-weight: bold;">${severity.level}</span><br>
            ${getQueuePositionText(incident)}
        `;
        
        if (assignedCount > 0) {
            popupText += `<br>Assigned Teams: ${assignedCount}`;
        }
        
        marker.bindPopup(popupText);

        marker.on('click', () => {
            openIncidentModal(incident.id);
        });

        activeIncidentMarkers[incident.id] = marker;
    });
    
    // 2. Update Rescuer Markers
    for (const id in activeRescuerMarkers) {
        map.removeLayer(activeRescuerMarkers[id]);
    }
    activeRescuerMarkers = {};

    rescuers.forEach(rescuer => {
        const icon = getRescuerIcon(rescuer.status);
        const marker = L.marker([rescuer.lat, rescuer.lng], { icon: icon }).addTo(map);
        
        const popupText = rescuer.status === 'dispatched' ? 
            `<b>Team #${rescuer.id}</b> - DISPATCHED (Incident #${rescuer.assignedIncidentId})` :
            `<b>Team #${rescuer.id}</b> - AVAILABLE`;
        
        marker.bindPopup(popupText);
        
        marker.on('click', () => {
            openRescuerModal(rescuer.id);
        });

        activeRescuerMarkers[rescuer.id] = marker;
    });
    
    // 3. Update dispatch lines
    updateDispatchLines();
    
    // 4. Update radius overlays
    updateAllIncidentRadii();
    
    document.getElementById('rescuer-count').textContent = rescuers.length;
}

// --- MODAL LOGIC ---

function openIncidentModal(id) {
    const incident = incidents.find(inc => inc.id === id);
    if (!incident) return;

    document.getElementById('modal-id').textContent = incident.id;
    document.getElementById('modal-created').textContent = formatDateTime(incident.created);
    document.getElementById('modal-latlng').textContent = `${incident.lat.toFixed(6)}, ${incident.lng.toFixed(6)}`;
    
    const calculatedSeverity = calculateSeverity(incident.confidence);
    const currentSeverity = getSeverityData(incident);
    document.getElementById('modal-severity-effective').innerHTML = `<span style="color: ${currentSeverity.color}; font-weight: bold;">${currentSeverity.level}</span>`;
    document.getElementById('modal-queue-position').textContent = getQueuePositionText(incident);
    document.getElementById('modal-confidence').textContent = incident.confidence;
    document.getElementById('modal-severity-calculated-auto').textContent = calculatedSeverity.level;
    
    // Show assigned rescuers
    const assignedRescuers = getAssignedRescuers(incident.id);
    const assignedListElement = document.getElementById('assigned-rescuer-list');
    assignedListElement.innerHTML = '';
    
    assignedRescuers.forEach(rescuer => {
        const listItem = document.createElement('li');
        listItem.innerHTML = `
            <span>Team #${rescuer.id} - ${formatTime(rescuer.deployed || incident.created)}</span>
            <button class="unassign-btn" onclick="unassignRescuer(${rescuer.id})">UNASSIGN</button>
        `;
        assignedListElement.appendChild(listItem);
    });
    
    document.getElementById('assigned-rescuer-count').textContent = assignedRescuers.length;
    
    // Calculate and display available rescuer distances
    const incidentLat = incident.lat;
    const incidentLng = incident.lng;

    const availableRescuers = rescuers.filter(r => r.status === 'available');
    const distances = availableRescuers.map(rescuer => ({
        id: rescuer.id,
        distance: parseFloat(calculateDistance(incidentLat, incidentLng, rescuer.lat, rescuer.lng))
    })).sort((a, b) => a.distance - b.distance); 

    const distanceListElement = document.getElementById('rescuer-distance-list');
    distanceListElement.innerHTML = '';

    distances.forEach(d => {
        const listItem = document.createElement('li');
        listItem.innerHTML = `
            <div>Rescuer Team **#${d.id}**</div>
            <div class="distance">${d.distance} km</div>
        `;
        distanceListElement.appendChild(listItem);
    });
    
    document.getElementById('rescuer-distance-count').textContent = availableRescuers.length;
    if (availableRescuers.length === 0) {
         distanceListElement.innerHTML = '<li>No available rescuers.</li>';
    }

    // Clue Log
    const cluesList = document.getElementById('modal-clues');
    cluesList.innerHTML = incident.clues.map(clue => `
        <li style="border-bottom: 1px solid #eee; padding: 5px 0;">
            (${clue.lat.toFixed(4)}, ${clue.lng.toFixed(4)}) - ${clue.description} 
            <em style="font-size: 0.8em; color: #999; float: right;">${formatDateTime(clue.timestamp)}</em>
        </li>
    `).join('');
    
    document.getElementById('incident-modal').style.display = 'block';
    map.flyTo([incident.lat, incident.lng], 12);
}

function closeModal(type) {
     if (type === 'incident') {
        document.getElementById('incident-modal').style.display = 'none';
     } else if (type === 'rescuer') {
         document.getElementById('rescuer-modal').style.display = 'none';
     }
}

function resolveIncident() {
    const id = parseInt(document.getElementById('modal-id').textContent);
    const incident = incidents.find(inc => inc.id === id);
    
    if (incident) {
        // Unassign all rescuers from this incident
        const assignedRescuers = getAssignedRescuers(id);
        assignedRescuers.forEach(rescuer => {
            rescuer.status = 'available';
            rescuer.assignedIncidentId = null;
            
            // Remove dispatch lines
            removeDispatchLine(rescuer.id);
        });

        incident.status = 'resolved';
        
        // Remove from priority queue
        incidentPriorityQueue.remove(incident);
        
        // Remove radius overlay
        removeIncidentRadius(incident.id);
        
        closeModal('incident');
        updateIncidentList();
        updateMapMarkers();
        updateSummaryMetrics();
        updatePriorityQueue();
        showNotification(`Incident #${id} resolved. ${assignedRescuers.length} team(s) freed.`, 'success');
    }
}

function updateSeverity() {
    const id = parseInt(document.getElementById('modal-id').textContent);
    const newSeverity = document.getElementById('manual-severity').value;
    const incident = incidents.find(inc => inc.id === id);

    if (incident) {
        const calculatedLevel = calculateSeverity(incident.confidence).level;
        if (newSeverity === calculatedLevel) {
            incident.manualSeverity = null;
            showNotification(`Manual override cleared for Incident #${id}. Reverting to automatic severity.`, 'info');
        } else {
            incident.manualSeverity = newSeverity; 
            showNotification(`Incident #${id} manually set to ${newSeverity} Priority.`, 'success');
        }
        
        // Update radius overlay with new severity
        updateIncidentRadius(incident);
        
        // Update priority queue with new priority
        updatePriorityQueue();
        
        closeModal('incident');
        updateIncidentList();
        updateMapMarkers();
        updateSummaryMetrics();
    }
}

// --- UTILITY FUNCTIONS ---

function updateSummaryMetrics() {
    const activeIncidents = incidents.filter(inc => inc.status === 'active');
    const totalActiveIncidents = activeIncidents.length;
    
    let totalReports = 0;
    let criticalCount = 0;

    activeIncidents.forEach(inc => {
        totalReports += inc.confidence;
        const severity = getSeverityData(inc);
        if (severity.level === 'High') {
            criticalCount++;
        }
    });

    const avgConfidence = totalActiveIncidents > 0 ? (totalReports / totalActiveIncidents).toFixed(1) : 0.0;

    document.getElementById('total-incidents').textContent = totalActiveIncidents;
    document.getElementById('critical-priority').textContent = criticalCount;
    document.getElementById('total-reports').textContent = totalReports;
    document.getElementById('avg-confidence').textContent = avgConfidence;
    document.getElementById('rescuer-count').textContent = rescuers.length;
}

function formatTime(date) {
    const now = new Date();
    const diff = Math.floor((now.getTime() - date.getTime()) / (1000 * 60)); 

    if (diff < 1) return 'Just now';
    if (diff < 60) return `${diff}m ago`;
    if (diff < 1440) return `${Math.floor(diff / 60)}h ago`;
    return `${Math.floor(diff / 1440)}d ago`;
}

function formatDateTime(date) {
    return date.toLocaleString('en-PH', { 
        month: 'short', 
        day: 'numeric', 
        year: 'numeric',
        hour: '2-digit', 
        minute: '2-digit' 
    });
}

function showNotification(message, type = 'success') {
    const notification = document.createElement('div');
    let bgColor = '#388e3c';
    if (type === 'error') bgColor = '#d32f2f';
    if (type === 'info') bgColor = '#007bff';
    
    notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background: ${bgColor};
        color: white;
        padding: 15px 20px;
        border-radius: 4px;
        box-shadow: 0 4px 6px rgba(0,0,0,0.2);
        z-index: 2000;
        animation: slideIn 0.3s;
    `;
    notification.textContent = message;
    document.body.appendChild(notification);
    
    setTimeout(() => {
        notification.style.animation = 'slideOut 0.3s';
        setTimeout(() => notification.remove(), 300);
    }, 3000);
}

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', () => {
    updateIncidentList();
    updateMapMarkers(); 
    updateSummaryMetrics();
    updatePriorityQueue();
});