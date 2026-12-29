// MediaPipe Pose Landmarker topology (33 points). "left" is the subject's own
// left side, as the Pose Landmarker reports it.

export const POSE_LANDMARKS = Object.freeze([
	'nose', 'left_eye_inner', 'left_eye', 'left_eye_outer', 'right_eye_inner', 'right_eye', 'right_eye_outer',
	'left_ear', 'right_ear', 'mouth_left', 'mouth_right', 'left_shoulder', 'right_shoulder', 'left_elbow',
	'right_elbow', 'left_wrist', 'right_wrist', 'left_pinky', 'right_pinky', 'left_index', 'right_index',
	'left_thumb', 'right_thumb', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle',
	'left_heel', 'right_heel', 'left_foot_index', 'right_foot_index',
]);

/** Index of the mirror landmark (left <-> right); the nose maps to itself. */
export const MIRROR = Object.freeze(POSE_LANDMARKS.map((name) => {
	const other = name.startsWith('left_') ? name.replace('left_', 'right_')
		: name.startsWith('right_') ? name.replace('right_', 'left_')
			: name.endsWith('_left') ? name.replace('_left', '_right')
				: name.endsWith('_right') ? name.replace('_right', '_left') : name;
	return POSE_LANDMARKS.indexOf(other);
}));

/** The landmarks the skeleton fit and the pose checks rely on. */
export const CORE_LANDMARKS = Object.freeze([
	'nose', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
	'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle',
]);
