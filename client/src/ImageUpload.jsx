/*
 * =============================================================================
 * ImageUpload.jsx
 * =============================================================================
 *
 * PURPOSE:
 *   Lets the user pick up to 3 payment screenshots, shows previews, and hands
 *   the files to ReportPage.
 *
 * WHAT TO BUILD:
 *   Component ImageUpload
 *     Props (input): onImages(filesArray). Call it every time the list
 *                    changes.
 *     Shows:
 *       - <input type="file" accept="image/*" multiple>
 *       - a small preview of each chosen image, each with a "Remove" button
 *       - a message if the user tries to add more than 3 images
 *
 * TALKS TO:
 *   - ReportPage.jsx, the parent that receives the files through onImages
 *   - The server receives them as the "images" form field. The limit of 3
 *     must match the multer setting in server/server.js.
 *
 * STEPS:
 *   1. Render the file input.
 *   2. In onChange: turn event.target.files into an array with Array.from,
 *      add it to the existing files, and keep at most 3.
 *   3. Save the list in state and call onImages(list).
 *   4. Show previews with URL.createObjectURL(file).
 *   5. Add Remove: filter that file out, update state, and call onImages again.
 *
 * CONCEPTS TO LEARN:
 *   - <input type="file"> and the File object
 *   - Array.from, filter and slice (update arrays without mutating them)
 *   - URL.createObjectURL for previews
 *   - Rendering lists with map() and the `key` prop
 */

import { useEffect, useRef, useState } from "react";

const MAX_IMAGES = 3; // must match the multer limit in server/server.js
const MAX_SIZE = 5 * 1024 * 1024; // must match MAX_FILE_SIZE in server/server.js

export default function ImageUpload({ onImages }) {
  const [items, setItems] = useState([]); // [{ id, file, url }]
  const [message, setMessage] = useState("");
  const inputRef = useRef(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Free the preview URLs when the component goes away.
  useEffect(() => {
    return () => itemsRef.current.forEach((item) => URL.revokeObjectURL(item.url));
  }, []);

  function update(next) {
    setItems(next);
    onImages(next.map((item) => item.file));
  }

  function handleChange(event) {
    const picked = Array.from(event.target.files || []);
    event.target.value = ""; // allow picking the same file again later
    const notes = [];

    const valid = picked.filter((file) => {
      if (!file.type.startsWith("image/")) {
        notes.push(`${file.name} is not an image.`);
        return false;
      }
      if (file.size > MAX_SIZE) {
        notes.push(`${file.name} is larger than 5 MB.`);
        return false;
      }
      return true;
    });

    const room = MAX_IMAGES - items.length;
    if (valid.length > room) {
      notes.push(`You can add at most ${MAX_IMAGES} screenshots.`);
    }

    const added = valid.slice(0, Math.max(room, 0)).map((file) => ({
      id: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`,
      file,
      url: URL.createObjectURL(file),
    }));

    setMessage(notes.join(" "));
    if (added.length) update([...items, ...added]);
  }

  function remove(id) {
    const gone = items.find((item) => item.id === id);
    if (gone) URL.revokeObjectURL(gone.url);
    setMessage("");
    update(items.filter((item) => item.id !== id));
  }

  return (
    <div className="image-upload">
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => inputRef.current?.click()}
        disabled={items.length >= MAX_IMAGES}
      >
        Add payment screenshots ({items.length}/{MAX_IMAGES})
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleChange}
        className="visually-hidden"
        aria-label="Add payment screenshots"
      />

      {items.length > 0 && (
        <ul className="preview-grid">
          {items.map((item) => (
            <li key={item.id} className="preview">
              <img src={item.url} alt={item.file.name} />
              <button type="button" className="btn btn-link" onClick={() => remove(item.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {message && <p className="field-error">{message}</p>}
    </div>
  );
}
